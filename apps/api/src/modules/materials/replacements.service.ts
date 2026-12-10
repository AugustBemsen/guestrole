import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  MaterialsStatus,
  ProjectStatus,
  REPLACEMENT_REMINDER_DAYS,
  REPLACEMENT_TTL_DAYS,
  ReplacementRequestStatus,
} from '@guestrole/shared';
import { DataSource, type EntityManager, In } from 'typeorm';
import { ParticipantEvent, recordEvent } from '../events/domain-events';
import { HeartbeatService } from '../ops/heartbeat.service';
import { Participant } from '../orders/entities/participant.entity';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { assertNoMysteryRoleNamed } from '../gifts/secrecy';
import { castMaterials, castMembers, slotsOf } from './cast-materials';
import { Material } from './entities/material.entity';
import { ReplacementRequest } from './entities/replacement-request.entity';

const DAY_MS = 24 * 3600_000;
/** Materials can change while casting is open or in production (GR-53). */
const MATERIALS_OPEN: readonly ProjectStatus[] = [
  ProjectStatus.CastingOpen,
  ProjectStatus.InProduction,
];

export type ReplacementView = {
  id: string;
  /** `expired` also when the open request is past its time and the job has not run yet. */
  status: ReplacementRequestStatus;
  reason: string | null;
  slots: { slot: string; label: string; kind: string; required: boolean }[];
  createdAt: string;
  expiresAt: string | null;
  fulfilledAt: string | null;
};

/**
 * Replacement requests (GR-21). The creator picks slots and a reason (CM02);
 * the fan answers on their cast page (GR-53) with `?request={id}`, uploading
 * only the requested slots, then submits. One open request per cast member
 * (partial unique index). Requests expire after 7 days with a P02 reminder
 * after 3.
 */
@Injectable()
export class ReplacementsService {
  private readonly logger = new Logger(ReplacementsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly heartbeats: HeartbeatService,
  ) {}

  /** CM02. */
  async request(
    creatorId: string,
    projectId: string,
    participantId: string,
    input: { slots: string[]; reason: string },
  ): Promise<ReplacementView> {
    const id = await this.db.transaction(async (em) => {
      const project = await em.getRepository(Project).findOneBy({ id: projectId });
      if (!project || project.creatorId !== creatorId)
        throw new NotFoundException('Project not found');
      // Serialise requests for this cast member.
      await em
        .getRepository(Participant)
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .where('p.id = :participantId', { participantId })
        .getOne();
      const member = (await castMembers(em, creatorId, projectId)).find(
        (m) => m.participantId === participantId,
      );
      if (!member) throw new NotFoundException('Cast member not found');
      if (!MATERIALS_OPEN.includes(project.status)) {
        throw new ConflictException({
          error: 'materials_locked',
          message: 'Materials can no longer change for this project.',
        });
      }
      const existing = await em
        .getRepository(ReplacementRequest)
        .findOneBy({ participantId, status: ReplacementRequestStatus.Open });
      // Past its 7 days but not swept yet: close it now so it doesn't block a new request.
      if (existing && isExpired(existing)) await expireRequests(em, [existing.id], new Date());
      else if (existing) {
        throw new ConflictException({
          error: 'replacement_already_open',
          message: 'This cast member already has an open replacement request.',
        });
      }
      if (member.isGift) {
        // The recipient reads this reason (P01, F04): it must not reveal their role (GR-31).
        const sold = await em.query(
          `SELECT "role_snapshot"->>'name' AS "name" FROM "orders" WHERE "id" = $1`,
          [member.orderId],
        );
        assertNoMysteryRoleNamed([input.reason], [member.roleName, sold[0]?.name]);
      }
      const allowed = slotsOf(member).map((s) => s.slot);
      const slots = [...new Set(input.slots)];
      const unknown = slots.filter((s) => !allowed.includes(s));
      if (!slots.length || unknown.length) {
        throw new UnprocessableEntityException({ error: 'unknown_slot', slots: unknown });
      }
      const current = (await castMaterials(em, [participantId])).filter((m) =>
        slots.includes(m.slot),
      );
      const row = await em.getRepository(ReplacementRequest).save({
        participantId,
        slots,
        materialIds: current.map((m) => m.id),
        reason: input.reason.trim(),
        status: ReplacementRequestStatus.Open,
        requestedBy: creatorId,
        expiresAt: new Date(Date.now() + REPLACEMENT_TTL_DAYS * DAY_MS),
      });
      if (current.length) {
        await em.update(
          Material,
          { id: In(current.map((m) => m.id)) },
          { replacementState: 'requested' },
        );
      }
      await em.update(Participant, participantId, {
        materialsStatus: MaterialsStatus.ReplacementRequested,
      });
      await recordEvent(em, ParticipantEvent.ReplacementRequested, 'participant', participantId, {
        requestId: row.id,
        projectId,
      });
      return row.id;
    });
    return this.view(await this.db.getRepository(ReplacementRequest).findOneByOrFail({ id }));
  }

  /** The fan's request, for the F04 replacement variant. Another participant's request is a 404. */
  async forParticipant(participantId: string, requestId: string): Promise<ReplacementView> {
    const row = await this.db
      .getRepository(ReplacementRequest)
      .findOneBy({ id: requestId, participantId });
    if (!row) throw new NotFoundException('Request not found');
    return this.view(row);
  }

  /** The open, unexpired request of a cast member, if any. */
  async open(
    participantId: string,
    em: EntityManager = this.db.manager,
  ): Promise<ReplacementRequest | null> {
    const row = await em.getRepository(ReplacementRequest).findOneBy({
      participantId,
      status: ReplacementRequestStatus.Open,
    });
    return row && !isExpired(row) ? row : null;
  }

  /** An upload made through a request may only touch its slots (server check, not just the UI). */
  async assertUploadAllowed(participantId: string, requestId: string, slot: string): Promise<void> {
    const row = await this.db
      .getRepository(ReplacementRequest)
      .findOneBy({ id: requestId, participantId });
    if (!row) throw new NotFoundException('Request not found');
    assertOpen(row);
    if (!row.slots.includes(slot)) {
      throw new UnprocessableEntityException({ error: 'slot_not_requested', slots: row.slots });
    }
  }

  /** The fan submits: every requested slot needs a file uploaded since the request. */
  async fulfil(participantId: string, requestId: string): Promise<ReplacementView> {
    await this.db.transaction(async (em) => {
      const row = await em
        .getRepository(ReplacementRequest)
        .createQueryBuilder('r')
        .setLock('pessimistic_write')
        .where('r.id = :requestId AND r.participantId = :participantId', {
          requestId,
          participantId,
        })
        .getOne();
      if (!row) throw new NotFoundException('Request not found');
      assertOpen(row);
      const fresh = (await castMaterials(em, [participantId])).filter(
        (m) => row.slots.includes(m.slot) && new Date(m.verifiedAt) >= row.createdAt,
      );
      const missing = row.slots.filter((s) => !fresh.some((m) => m.slot === s));
      if (missing.length) {
        // GR-39: an upload still waiting for its malware scan is not missing, just not checked yet.
        const [scanning]: unknown[] = await em.query(
          `SELECT 1 FROM "materials" WHERE "participant_id" = $1 AND "slot" = ANY($2::text[])
              AND "access_state" = 'pending_scan' AND "deleted_at" IS NULL AND "created_at" >= $3 LIMIT 1`,
          [participantId, missing, row.createdAt],
        );
        if (scanning) {
          throw new ConflictException({
            error: 'files_scanning',
            message: 'We are still checking your new files. Try again in a minute.',
          });
        }
        throw new UnprocessableEntityException({ error: 'replacement_incomplete', missing });
      }
      await em.update(ReplacementRequest, row.id, {
        status: ReplacementRequestStatus.Fulfilled,
        fulfilledAt: new Date(),
      });
      await em.update(
        Material,
        { id: In(fresh.map((m) => m.id)) },
        { replacementState: 'replaced' },
      );
      await em.update(Participant, participantId, { materialsStatus: MaterialsStatus.Submitted });
      const participant = await em
        .getRepository(Participant)
        .findOneByOrFail({ id: participantId });
      const role = await em
        .getRepository(Role)
        .findOneOrFail({ where: { id: participant.roleId }, withDeleted: true });
      await recordEvent(em, ParticipantEvent.ReplacementFulfilled, 'participant', participantId, {
        requestId: row.id,
        projectId: role.projectId,
        roleId: role.id,
        slots: row.slots,
      });
    });
    return this.forParticipant(participantId, requestId);
  }

  @Cron(CronExpression.EVERY_10_MINUTES, { name: 'replacements' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.heartbeats.track('replacements', () => this.sweep());
  }

  /** Expires overdue requests and queues P02 reminders. Safe to run on several instances. */
  async sweep(now = new Date()): Promise<{ expired: number; reminded: number }> {
    return this.db.transaction(async (em) => {
      const expired = await expireRequests(em, null, now);
      const [due]: [{ id: string; participant_id: string }[], number] = await em.query(
        `UPDATE "replacement_requests" SET "reminded_at" = $1, "updated_at" = now()
          WHERE "status" = 'open' AND "reminded_at" IS NULL AND "expires_at" > $1
            AND "created_at" <= $2
          RETURNING "id", "participant_id"`,
        [
          now.toISOString(),
          new Date(now.getTime() - REPLACEMENT_REMINDER_DAYS * DAY_MS).toISOString(),
        ],
      );
      for (const r of due) {
        await recordEvent(
          em,
          ParticipantEvent.ReplacementReminder,
          'participant',
          r.participant_id,
          {
            requestId: r.id,
          },
        );
      }
      if (expired.length) this.logger.log(`Expired ${expired.length} replacement request(s)`);
      return { expired: expired.length, reminded: due.length };
    });
  }

  async view(row: ReplacementRequest): Promise<ReplacementView> {
    const participant = await this.db
      .getRepository(Participant)
      .findOneByOrFail({ id: row.participantId });
    const role = await this.db
      .getRepository(Role)
      .findOneOrFail({ where: { id: participant.roleId }, withDeleted: true });
    const labels = new Map(slotsOf({ roleExtras: role.extras }).map((s) => [s.slot, s]));
    return {
      id: row.id,
      status:
        row.status === ReplacementRequestStatus.Open && isExpired(row)
          ? ReplacementRequestStatus.Expired
          : row.status,
      reason: row.reason,
      slots: row.slots.map((slot) => {
        const s = labels.get(slot);
        return {
          slot,
          label: s?.label ?? slot,
          kind: s?.kind ?? 'photo',
          required: s?.required ?? false,
        };
      }),
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      fulfilledAt: row.fulfilledAt?.toISOString() ?? null,
    };
  }
}

/**
 * Marks open requests past their time as expired (all of them, or the given ids). The original files stay;
 * the cast member is no longer flagged as owing a replacement.
 */
async function expireRequests(
  em: EntityManager,
  ids: string[] | null,
  now: Date,
): Promise<{ id: string; participant_id: string }[]> {
  const [expired]: [{ id: string; participant_id: string }[], number] = await em.query(
    `UPDATE "replacement_requests" SET "status" = 'expired', "updated_at" = now()
      WHERE "status" = 'open' AND "expires_at" <= $1 AND ($2::uuid[] IS NULL OR "id" = ANY($2::uuid[]))
      RETURNING "id", "participant_id"`,
    [now.toISOString(), ids],
  );
  for (const r of expired) {
    await em.query(
      `UPDATE "participants" SET "materials_status" = 'submitted'
        WHERE "id" = $1 AND "materials_status" = 'replacement_requested'`,
      [r.participant_id],
    );
    await em.query(
      `UPDATE "materials" SET "replacement_state" = NULL
        WHERE "participant_id" = $1 AND "replacement_state" = 'requested'`,
      [r.participant_id],
    );
  }
  return expired;
}

function isExpired(row: Pick<ReplacementRequest, 'expiresAt'>): boolean {
  return !!row.expiresAt && row.expiresAt.getTime() <= Date.now();
}

function assertOpen(row: ReplacementRequest) {
  if (row.status === ReplacementRequestStatus.Open && !isExpired(row)) return;
  throw new ConflictException({
    error: 'replacement_closed',
    status:
      row.status === ReplacementRequestStatus.Open ? ReplacementRequestStatus.Expired : row.status,
    message: 'This replacement request is no longer open.',
  });
}
