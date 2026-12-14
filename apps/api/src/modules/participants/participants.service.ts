import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ActionTokenPurpose,
  CONSENT_VERSION,
  MaterialAccessState,
  type MaterialSlot,
  MaterialsStatus,
  PARTICIPANT_DRAFT_TTL_SECONDS,
  PaymentStatus,
  ProjectStatus,
  REFUND_POLICY_VERSION,
} from '@guestrole/shared';
import { DataSource, type EntityManager, In, IsNull, Not } from 'typeorm';
import { ActionTokensService } from '../auth/action-tokens.service';
import { assertCreatorSelling } from '../creators/creator-availability';
import { Material } from '../materials/entities/material.entity';
import { Consent } from '../orders/entities/consent.entity';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import {
  checkCompleteness,
  type Completeness,
  type ConsentAnswers,
  type ConsentRequirements,
  consentRequirements,
  missingConsents,
  slotsForRole,
} from './completeness';
import type { ConsentDto, CreateParticipantDto } from './participants.dto';

export interface DraftSlot extends MaterialSlot {
  material: { id: string; mime: string; version: number; scanning: boolean } | null;
  /** The last file uploaded here failed the malware scan and was deleted (GR-39): upload it again. */
  rejected: boolean;
}

export interface ParticipantDraft {
  id: string;
  roleId: string;
  projectId: string;
  name: string | null;
  email: string | null;
  materialsStatus: string;
  orderId: string | null;
  slots: DraftSlot[];
  consentVersion: string;
  refundPolicyVersion: string;
  consentRequirements: ConsentRequirements;
  consent: (ConsentAnswers & { version: string; recordedAt: Date }) | null;
  completeness: Completeness;
}

interface DraftContext {
  participant: Participant;
  role: Role;
  project: Project;
  slots: MaterialSlot[];
  requirements: ConsentRequirements;
  /** The participant has a pending or paid order, so the draft can no longer change. */
  locked: boolean;
  /** The recipient of a mystery gift (GR-30): no refund policy, and the draft rules above do not apply. */
  giftRecipient: boolean;
}

export const hashIp = (ip: string | undefined) =>
  ip ? createHash('sha256').update(ip).digest('hex') : null;

/**
 * Personal participant drafts (GR-13, API side). The fan gives name and email,
 * uploads the required photos (GR-12) and consents, all before checkout. The
 * same completeness check gates checkout (GR-14) on the server.
 */
@Injectable()
export class ParticipantsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly tokens: ActionTokensService,
  ) {}

  async createDraft(
    dto: CreateParticipantDto,
  ): Promise<{ token: string; draft: ParticipantDraft }> {
    const { token, id } = await this.db.transaction(async (em) => {
      const role = await em.findOneBy(Role, { id: dto.roleId });
      if (!role) throw new NotFoundException('Role not found');
      const project = await em.findOneByOrFail(Project, { id: role.projectId });
      assertCastingOpen(project);
      await assertCreatorSelling(em, project.creatorId);
      // Every spot sold: say so now, before the fan uploads anything. A
      // reserved spot can still come back, so that is not sold out.
      const [open] = await em.query(
        `SELECT 1 FROM "spots" WHERE "role_id" = $1 AND "state" IN ('available', 'reserved') LIMIT 1`,
        [role.id],
      );
      if (!open) {
        throw new ConflictException({
          error: 'sold_out',
          message: 'Every spot for this role has been taken.',
        });
      }

      const participant = await em.save(Participant, {
        roleId: role.id,
        name: dto.name,
        email: dto.email,
      });
      const issued = await this.tokens.issue(
        ActionTokenPurpose.ParticipantDraft,
        participant.id,
        PARTICIPANT_DRAFT_TTL_SECONDS,
        em,
      );
      return { token: issued.token, id: participant.id };
    });
    return { token, draft: await this.getDraft(id) };
  }

  async getDraft(
    participantId: string,
    em: EntityManager = this.db.manager,
  ): Promise<ParticipantDraft> {
    const ctx = await this.context(em, participantId);
    const [materials, consent, rejected] = await Promise.all([
      this.currentMaterials(em, participantId),
      this.currentConsent(em, ctx.participant),
      this.rejectedSlots(em, participantId),
    ]);
    const bySlot = new Map(materials.map((m) => [m.slot, m]));
    const answers = consent ? answersOf(consent) : null;
    return {
      id: ctx.participant.id,
      roleId: ctx.role.id,
      projectId: ctx.project.id,
      name: ctx.participant.name,
      email: ctx.participant.email,
      materialsStatus: ctx.participant.materialsStatus,
      orderId: ctx.participant.orderId,
      slots: ctx.slots.map((s) => {
        const m = bySlot.get(s.slot);
        return {
          ...s,
          material: m
            ? {
                id: m.id,
                mime: m.mime,
                version: m.version,
                scanning: m.accessState === MaterialAccessState.PendingScan,
              }
            : null,
          rejected: rejected.has(s.slot),
        };
      }),
      consentVersion: ctx.role.consentVersion ?? CONSENT_VERSION,
      refundPolicyVersion: REFUND_POLICY_VERSION,
      consentRequirements: ctx.requirements,
      consent:
        consent && answers
          ? { ...answers, version: consent.consentVersion, recordedAt: consent.createdAt }
          : null,
      completeness: checkCompleteness({
        slots: ctx.slots,
        filledSlots: bySlot.keys(),
        consent: answers,
        requirements: ctx.requirements,
      }),
    };
  }

  /**
   * Records consent as a new immutable row (a change never edits the old one).
   * Every required box must be ticked; the 422 lists what is missing.
   */
  async recordConsent(
    participantId: string,
    dto: ConsentDto,
    ip?: string,
  ): Promise<ParticipantDraft> {
    return this.db.transaction(async (em) => {
      const ctx = await this.context(em, participantId, true);
      assertEditable(ctx);
      return this.saveConsent(em, ctx, dto, ip);
    });
  }

  /**
   * A gift recipient's consent on F04 gift variant (GR-30), after they claimed the gift. The order is already
   * paid, so the draft lock does not apply; consent can change only until they submit. No refund policy: the
   * recipient did not pay.
   */
  async recordRecipientConsent(
    participantId: string,
    dto: ConsentDto,
    ip?: string,
  ): Promise<ParticipantDraft> {
    return this.db.transaction(async (em) => {
      const ctx = await this.context(em, participantId, true);
      if (!ctx.giftRecipient) throw new NotFoundException('Participant not found');
      if (ctx.participant.materialsStatus !== MaterialsStatus.Incomplete) {
        throw new ConflictException({
          error: 'already_submitted',
          message: 'Your casting is already confirmed. Contact support to change your consent.',
        });
      }
      return this.saveConsent(em, ctx, dto, ip);
    });
  }

  private async saveConsent(
    em: EntityManager,
    ctx: DraftContext,
    dto: ConsentDto,
    ip?: string,
  ): Promise<ParticipantDraft> {
    const participantId = ctx.participant.id;
    const answers: ConsentAnswers = {
      age18Plus: dto.age18Plus,
      likeness: dto.likeness,
      aiDisclosure: dto.aiDisclosure,
      training: dto.training ?? false,
      voice: dto.voice ?? false,
      refundPolicy: dto.refundPolicy ?? false,
    };
    const missing = missingConsents(answers, ctx.requirements);
    if (missing.length) {
      throw new UnprocessableEntityException({ error: 'consent_incomplete', missing });
    }
    const consent = await em.save(Consent, {
      participantId,
      consentVersion: ctx.role.consentVersion ?? CONSENT_VERSION,
      scopes: {
        likeness: answers.likeness,
        voice: answers.voice,
        training: answers.training,
        aiDisclosure: answers.aiDisclosure,
      },
      age18Plus: answers.age18Plus,
      acceptedRefundPolicyVersion: ctx.requirements.refundPolicy ? REFUND_POLICY_VERSION : null,
      ipHash: hashIp(ip),
    });
    await em.update(Participant, participantId, { consentId: consent.id });
    return this.getDraft(participantId, em);
  }

  /**
   * The draft can still change (GR-54): confirming an upload made before checkout must not swap a file
   * once the order is live. After payment, changes go through the cast link (GR-53) and its rules.
   */
  async assertDraftEditable(participantId: string): Promise<void> {
    assertEditable(await this.context(this.db.manager, participantId));
  }

  /** Slot rules for an upload: the slot must exist on the role and the file must be its kind. */
  async slotFor(participantId: string, slot: string): Promise<MaterialSlot> {
    const ctx = await this.context(this.db.manager, participantId);
    assertEditable(ctx);
    const found = ctx.slots.find((s) => s.slot === slot);
    if (!found) throw new UnprocessableEntityException({ error: 'unknown_slot', slot });
    return found;
  }

  /**
   * Slot rules for a cast member's own page (GR-53): the slot must exist on the
   * role. No draft lock here; the caller checks the project and payment state.
   */
  async castSlotFor(participantId: string, slot: string): Promise<MaterialSlot> {
    const ctx = await this.context(this.db.manager, participantId);
    const found = ctx.slots.find((s) => s.slot === slot);
    if (!found) throw new UnprocessableEntityException({ error: 'unknown_slot', slot });
    return found;
  }

  private async context(
    em: EntityManager,
    participantId: string,
    lock = false,
  ): Promise<DraftContext> {
    const qb = em
      .getRepository(Participant)
      .createQueryBuilder('p')
      .addSelect(['p.name', 'p.email'])
      .where('p.id = :participantId', { participantId });
    if (lock) qb.setLock('pessimistic_write');
    const participant = await qb.getOne();
    if (!participant) throw new NotFoundException('Participant not found');
    const role = await em.findOneByOrFail(Role, { id: participant.roleId });
    const project = await em.findOneByOrFail(Project, { id: role.projectId });
    const slots = slotsForRole(role);
    const order = participant.orderId
      ? await em.findOne(Order, {
          where: { id: participant.orderId },
          select: { id: true, paymentStatus: true, isGift: true },
        })
      : null;
    const giftRecipient = order?.isGift === true;
    return {
      participant,
      role,
      project,
      slots,
      requirements: consentRequirements(slots, project.disclosures ?? {}, { giftRecipient }),
      locked: order !== null && LIVE_PAYMENT_STATUSES.includes(order.paymentStatus),
      giftRecipient,
    };
  }

  /**
   * The fan's current file per slot (highest version wins). A file waiting for the malware scan (GR-39) counts:
   * the fan sees it as "checking" and it fills the slot for completeness; if the scan rejects it, the slot falls
   * back to the previous file or becomes empty again, and the fan is told.
   */
  private currentMaterials(em: EntityManager, participantId: string) {
    return em.getRepository(Material).find({
      where: {
        participantId,
        verifiedAt: Not(IsNull()),
        accessState: In([
          MaterialAccessState.PendingPayment,
          MaterialAccessState.Available,
          MaterialAccessState.PendingScan,
        ]),
      },
      order: { version: 'ASC' },
    });
  }

  /** Slots whose latest verified upload was infected (GR-39), until the fan uploads a newer file. */
  private async rejectedSlots(em: EntityManager, participantId: string): Promise<Set<string>> {
    const rows: { slot: string; accessState: string }[] = await em.query(
      `SELECT DISTINCT ON ("slot") "slot", "access_state" AS "accessState" FROM "materials"
        WHERE "participant_id" = $1 AND "verified_at" IS NOT NULL
        ORDER BY "slot", "version" DESC, "created_at" DESC`,
      [participantId],
    );
    return new Set(
      rows.filter((r) => r.accessState === MaterialAccessState.Infected).map((r) => r.slot),
    );
  }

  private async currentConsent(em: EntityManager, participant: Participant) {
    if (!participant.consentId) return null;
    return em.findOneBy(Consent, { id: participant.consentId, participantId: participant.id });
  }
}

export function answersOf(consent: Consent): ConsentAnswers {
  return {
    age18Plus: consent.age18Plus,
    likeness: consent.scopes.likeness,
    aiDisclosure: consent.scopes.aiDisclosure === true,
    training: consent.scopes.training,
    voice: consent.scopes.voice,
    refundPolicy: consent.acceptedRefundPolicyVersion !== null,
  };
}

export function assertCastingOpen(project: Project, now = new Date()) {
  if (
    project.status !== ProjectStatus.CastingOpen ||
    (project.closesAt && project.closesAt <= now)
  ) {
    throw new ConflictException({
      error: 'project_closed',
      message: 'Casting for this project has closed',
    });
  }
}

const LIVE_PAYMENT_STATUSES: PaymentStatus[] = [PaymentStatus.Pending, PaymentStatus.Paid];

/** Uploads and consent can change until the participant has a live (pending or paid) order. */
function assertEditable(ctx: DraftContext) {
  if (ctx.locked) {
    throw new ConflictException({
      error: 'draft_locked',
      message: 'This draft is already at checkout',
    });
  }
}
