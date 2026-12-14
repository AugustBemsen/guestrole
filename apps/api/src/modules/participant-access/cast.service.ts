import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Inject,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  MaterialAccessState,
  MaterialsStatus,
  PaymentStatus,
  ProjectStatus,
  UpdateDeliveryStatus,
} from '@guestrole/shared';
import { DataSource, type EntityManager, Not } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { EMAIL_CONFIG, type EmailConfig } from '../emails/email.config';
import { OrderEvent, ParticipantEvent, recordEvent } from '../events/domain-events';
import { Gift } from '../gifts/entities/gift.entity';
import { recipientSafeRole } from '../gifts/secrecy';
import type { ConsentDto } from '../participants/participants.dto';
import { Material } from '../materials/entities/material.entity';
import { MediaService, mediaKindOf } from '../materials/media.service';
import { Order } from '../orders/entities/order.entity';
import { Participant } from '../orders/entities/participant.entity';
import { ParticipantsService } from '../participants/participants.service';
import { orderRef } from '../payments/order-status.service';
import { Project } from '../projects/entities/project.entity';
import { Role } from '../roles/entities/role.entity';
import { Spot } from '../roles/entities/spot.entity';
import { StorageService } from '../storage/storage.service';
import type { CastUploadDto } from './cast.dto';
import { ReplacementsService, type ReplacementView } from '../materials/replacements.service';
import { UpdateDelivery } from '../updates/entities/update-delivery.entity';
import { UpdatesService } from '../updates/updates.service';

/** Materials can change while the project is live and not yet released (GR-53). */
const MATERIALS_OPEN: readonly ProjectStatus[] = [
  ProjectStatus.CastingOpen,
  ProjectStatus.InProduction,
];
/** Order states that make someone a cast member whose page can be viewed. */
const VIEWABLE: readonly PaymentStatus[] = [
  PaymentStatus.Paid,
  PaymentStatus.Refunded,
  PaymentStatus.Disputed,
];
/** At most this many link emails per cast member per hour, whatever the IP. */
const LINK_REQUESTS_PER_HOUR = 3;

export interface CastDetails {
  participant: { id: string; name: string | null };
  order: { ref: string; status: PaymentStatus; isGift: boolean };
  project: {
    id: string;
    title: string | null;
    status: ProjectStatus;
    artworkUrl: string | null;
    releaseEstimate: string | null;
    /** Only once released. */
    releaseUrl: string | null;
    /** The creator's release message, once released. */
    releaseMessage: string | null;
    creator: { displayName: string; slug: string | null };
  };
  /**
   * For a mystery gift recipient the role stays hidden until the project is released: ID, name and type are
   * null (the ID would open the public role page), and the promised appearance is never shown (GR-30, GR-31).
   */
  role: {
    id: string | null;
    name: string | null;
    typeLabel: string | null;
    promisedAppearance: string | null;
  };
  /** Gift recipients only (GR-30): F04 gift variant until `submitted`, then the normal page. */
  gift: {
    /** Consent and required photos are in. Until then: consent, upload, submit. */
    submitted: boolean;
    from: string | null;
    message: string | null;
    /** The creator's consent-safe summary of the role (secrecy.ts). */
    disclosure: string | null;
  } | null;
  spotNumber: number | null;
  /** Cast updates this fan received (GR-22); open media with `GET …/updates/:id/media`. */
  updates: { id: string; body: string; sentAt: Date; mediaKind: 'image' | 'clip' | null }[];
  consent: { version: string; recordedAt: Date } | null;
  supportEmail: string;
}

export interface CastMaterialSlot {
  slot: string;
  label: string;
  kind: string;
  required: boolean;
  /** Voice slots (GR-38): what to say and the longest recording accepted, in seconds. */
  prompt?: string | null;
  maxSeconds?: number;
  material: {
    id: string;
    version: number;
    mime: string;
    /** 5-minute signed preview URL; null if no preview could be made (HEIC). */
    previewUrl: string | null;
  } | null;
}

export interface CastMaterials {
  /** Add or replace photos: casting open or in production, and the order is paid. */
  canChange: boolean;
  slots: CastMaterialSlot[];
  /** The creator's open replacement request (GR-21): highlight these slots. */
  replacement: ReplacementView | null;
}

interface CastContext {
  participant: Participant;
  order: Order;
  role: Role;
  project: Project;
}

/** The fan's casting page behind /cast/{token} (GR-53). The guard resolved the participant. */
@Injectable()
export class CastService {
  private readonly logger = new Logger(CastService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig,
    private readonly participants: ParticipantsService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly replacements: ReplacementsService,
    private readonly updates: UpdatesService,
  ) {}

  async details(participantId: string): Promise<CastDetails> {
    const { participant, order, role, project } = await this.context(participantId);
    const creator = await this.db.getRepository(Creator).findOneByOrFail({ id: project.creatorId });
    const spot = order.spotId
      ? await this.db.getRepository(Spot).findOneBy({ id: order.spotId, orderId: order.id })
      : null;
    const updates: {
      id: string;
      body: string;
      sent_at: Date;
      media_kind: 'image' | 'clip' | null;
    }[] = await this.db.query(
      `SELECT u."id", u."body", d."created_at" AS sent_at, u."media_kind"
         FROM "update_deliveries" d JOIN "updates" u ON u."id" = d."update_id"
        WHERE d."participant_id" = $1 AND d."status" <> 'skipped'
          AND ($2::boolean = false OR d."status" = 'sent')
        ORDER BY d."created_at" ASC`,
      // A gift recipient sees an update only once it passed the mystery check and was sent (GR-31).
      [participant.id, order.isGift],
    );
    const draft = await this.participants.getDraft(participant.id);
    const hidden = order.isGift && project.status !== ProjectStatus.Released;
    return {
      participant: { id: participant.id, name: draft.name },
      order: { ref: orderRef(order.id), status: order.paymentStatus, isGift: order.isGift },
      project: {
        id: project.id,
        title: project.title,
        status: project.status,
        artworkUrl: project.artworkKey ? this.storage.publicUrl(project.artworkKey) : null,
        releaseEstimate: project.releaseEstimateCurrent,
        releaseUrl: project.status === ProjectStatus.Released ? project.releaseUrl : null,
        releaseMessage: project.status === ProjectStatus.Released ? project.releaseMessage : null,
        creator: { displayName: creator.displayName, slug: creator.slug },
      },
      role: hidden
        ? { id: null, name: null, typeLabel: null, promisedAppearance: null }
        : {
            id: role.id,
            name: role.name,
            typeLabel: role.typeLabel,
            promisedAppearance: order.isGift ? null : order.roleSnapshot.promisedAppearance,
          },
      gift: order.isGift ? await this.giftPart(participant, order, role) : null,
      spotNumber: spot?.spotNumber ?? null,
      updates: updates.map((u) => ({
        id: u.id,
        body: u.body,
        sentAt: u.sent_at,
        mediaKind: u.media_kind,
      })),
      consent: draft.consent
        ? { version: draft.consent.version, recordedAt: draft.consent.recordedAt }
        : null,
      supportEmail: this.emailConfig.supportEmail,
    };
  }

  async materials(participantId: string): Promise<CastMaterials> {
    const ctx = await this.context(participantId);
    const draft = await this.participants.getDraft(participantId);
    const slots = await Promise.all(
      draft.slots.map(async ({ material, ...slot }) => ({
        slot: slot.slot,
        label: slot.label,
        kind: slot.kind,
        required: slot.required,
        rejected: slot.rejected,
        ...(slot.kind === 'voice'
          ? { prompt: slot.prompt ?? null, maxSeconds: slot.maxSeconds }
          : {}),
        material: material
          ? {
              ...material,
              previewUrl: await this.media
                .createDownloadUrl(material.id, { kind: 'participant', participantId }, 'preview')
                .then((r) => r.url)
                .catch(() => null),
            }
          : null,
      })),
    );
    const open = await this.replacements.open(participantId);
    return {
      canChange: canChange(ctx),
      slots,
      replacement: open ? await this.replacements.view(open) : null,
    };
  }

  async createUpload(participantId: string, dto: CastUploadDto) {
    const ctx = await this.context(participantId);
    assertCanChange(ctx);
    const slot = await this.participants.castSlotFor(participantId, dto.slot);
    if (dto.requestId)
      await this.replacements.assertUploadAllowed(participantId, dto.requestId, dto.slot);
    const kind = mediaKindOf(dto.mime);
    if (kind && kind !== slot.kind) {
      throw new UnprocessableEntityException({ error: 'wrong_kind_for_slot', expected: slot.kind });
    }
    // A recording the creator could never hear: their voice consent comes first (GR-38).
    if (
      slot.kind === 'voice' &&
      !(await this.participants.getDraft(participantId)).consent?.voice
    ) {
      throw new ConflictException({
        error: 'voice_consent_required',
        message: 'Agree to the use of your voice before adding a recording.',
      });
    }
    const { requestId: _requestId, ...upload } = dto;
    return this.media.createUploadUrl({ participantId, ...upload });
  }

  /**
   * Checks the file (GR-12), supersedes the old version, and tells the creator (C-E07, batched). With malware
   * scanning on (GR-39) the creator is told when the scan finds the file clean, never before.
   */
  async confirmUpload(participantId: string, materialId: string): Promise<Material> {
    const ctx = await this.context(participantId);
    assertCanChange(ctx);
    // The slot decides whether this is a replacement; it never changes after the upload URL.
    const target = await this.db.getRepository(Material).findOne({
      where: { id: materialId, participantId },
      select: { id: true, slot: true },
    });
    // A replacement upload is reported once, when the fan submits the request (GR-21).
    const replacing =
      target && (await this.replacements.open(participantId))?.slots.includes(target.slot);
    // A gift recipient still onboarding is reported once, on submit (GR-30).
    const onboarding =
      ctx.order.isGift && ctx.participant.materialsStatus === MaterialsStatus.Incomplete;
    const notify = Boolean(target && !replacing && !onboarding);
    // verifiedNow is true for exactly one of several concurrent confirms (GR-54): one C-E07 event. With malware
    // scanning on (GR-39) the scan job sends it once the file is clean.
    const { material, verifiedNow } = await this.media.confirm(materialId, participantId, {
      notifyCreator: notify,
    });
    if (verifiedNow && notify && material.accessState !== MaterialAccessState.PendingScan) {
      await this.db.transaction((em) =>
        recordEvent(em, ParticipantEvent.MaterialsUpdated, 'participant', participantId, {
          projectId: ctx.project.id,
          roleId: ctx.role.id,
          slot: material.slot,
          version: material.version,
        }),
      );
    }
    return material;
  }

  /** F04 gift variant: the recipient's consent (no refund policy: they did not pay). */
  async recipientConsent(participantId: string, dto: ConsentDto, ip?: string) {
    const ctx = await this.context(participantId);
    assertGiftRecipient(ctx);
    assertCanChange(ctx);
    return this.participants.recordRecipientConsent(participantId, dto, ip);
  }

  /**
   * F04 gift variant "Submit": consent and every required photo are in. The order is already paid, so the
   * creator sees the materials at once; G07 to the recipient and C-E07 to the creator. Submitting again is a
   * no-op.
   */
  async submitGift(participantId: string): Promise<CastDetails> {
    const ctx = await this.context(participantId);
    assertGiftRecipient(ctx);
    assertCanChange(ctx);
    await this.db.transaction(async (em) => {
      const locked = await em
        .getRepository(Participant)
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .where('p.id = :participantId', { participantId })
        .getOneOrFail();
      // Submitted before (a replacement request since then is handled by its own flow).
      if (locked.materialsStatus !== MaterialsStatus.Incomplete) return;
      const draft = await this.participants.getDraft(participantId, em);
      if (!draft.completeness.complete) {
        throw new UnprocessableEntityException({
          error: 'draft_incomplete',
          message: 'Add the required photos and consent first.',
          completeness: draft.completeness,
        });
      }
      await em.update(Participant, participantId, { materialsStatus: MaterialsStatus.Submitted });
      await recordEvent(em, OrderEvent.GiftMaterialsSubmitted, 'order', ctx.order.id, {
        participantId,
        projectId: ctx.project.id,
        roleId: ctx.role.id,
      });
    });
    return this.details(participantId);
  }

  private async giftPart(
    participant: Participant,
    order: Order,
    role: Role,
  ): Promise<NonNullable<CastDetails['gift']>> {
    const gift = await this.db
      .getRepository(Gift)
      .createQueryBuilder('g')
      .addSelect('g.message')
      .where('g.orderId = :orderId', { orderId: order.id })
      .getOne();
    const buyer = await this.db
      .getRepository(Order)
      .createQueryBuilder('o')
      .select('o.id')
      .addSelect('o.buyerName')
      .where('o.id = :id', { id: order.id })
      .getOne();
    return {
      submitted: participant.materialsStatus !== MaterialsStatus.Incomplete,
      from: buyer?.buyerName ?? null,
      message: gift?.message ?? null,
      disclosure: recipientSafeRole(role).disclosure,
    };
  }

  /** Media of a cast update this fan received. Ends with a refund or a cancelled project. */
  async updateMedia(participantId: string, updateId: string) {
    const ctx = await this.context(participantId);
    if (
      ctx.order.paymentStatus !== PaymentStatus.Paid ||
      ctx.project.status === ProjectStatus.Cancelled
    ) {
      throw new ForbiddenException({
        error: 'not_cast',
        message: 'There is no casting on this link.',
      });
    }
    const received = await this.db.getRepository(UpdateDelivery).existsBy({
      updateId,
      participantId,
      status: Not(UpdateDeliveryStatus.Skipped),
    });
    if (!received) throw new NotFoundException('Update not found');
    return this.updates.signedMedia(updateId);
  }

  /** F04 replacement variant: the request's reason and slots, whatever its status. */
  async replacement(participantId: string, requestId: string): Promise<ReplacementView> {
    await this.context(participantId);
    return this.replacements.forParticipant(participantId, requestId);
  }

  async submitReplacement(participantId: string, requestId: string): Promise<ReplacementView> {
    const ctx = await this.context(participantId);
    assertCanChange(ctx);
    return this.replacements.fulfil(participantId, requestId);
  }

  /**
   * "Resend my link": queues a fresh link for every cast record with this
   * email. Same answer whether or not the email is known; the caller is rate
   * limited per IP, and each cast member gets at most 3 link emails an hour.
   */
  async requestLink(email: string): Promise<void> {
    await this.db.transaction(async (em) => {
      const rows: { id: string }[] = await em.query(
        `SELECT p."id" FROM "participants" p
           JOIN "orders" o ON o."id" = p."order_id"
          WHERE p."email" = $1 AND o."payment_status" = ANY($2) AND o."needs_refund" = false`,
        [email, [PaymentStatus.Paid, PaymentStatus.Disputed]],
      );
      for (const { id } of rows) {
        if ((await this.recentLinkRequests(em, id)) >= LINK_REQUESTS_PER_HOUR) continue;
        await recordEvent(em, ParticipantEvent.CastLinkRequested, 'participant', id);
      }
    });
  }

  private async recentLinkRequests(em: EntityManager, participantId: string): Promise<number> {
    const [{ n }] = await em.query(
      `SELECT count(*)::int AS n FROM "domain_events"
        WHERE "type" = $1 AND "aggregate_id" = $2 AND "created_at" > now() - interval '1 hour'`,
      [ParticipantEvent.CastLinkRequested, participantId],
    );
    return n as number;
  }

  private async context(participantId: string): Promise<CastContext> {
    const participant = await this.db
      .getRepository(Participant)
      .findOneByOrFail({ id: participantId });
    const order = participant.orderId
      ? await this.db.getRepository(Order).findOneBy({ id: participant.orderId })
      : null;
    if (!order || !VIEWABLE.includes(order.paymentStatus) || order.needsRefund) {
      throw new ForbiddenException({
        error: 'not_cast',
        message: 'There is no casting on this link.',
      });
    }
    const role = await this.db
      .getRepository(Role)
      .findOneOrFail({ where: { id: participant.roleId }, withDeleted: true });
    const project = await this.db.getRepository(Project).findOneByOrFail({ id: role.projectId });
    return { participant, order, role, project };
  }
}

function assertGiftRecipient(ctx: CastContext) {
  if (!ctx.order.isGift) {
    throw new ConflictException({
      error: 'not_a_gift',
      message: 'This step is only for gift recipients.',
    });
  }
}

function canChange(ctx: CastContext): boolean {
  return (
    MATERIALS_OPEN.includes(ctx.project.status) && ctx.order.paymentStatus === PaymentStatus.Paid
  );
}

function assertCanChange(ctx: CastContext) {
  if (canChange(ctx)) return;
  throw new ConflictException({
    error: 'materials_locked',
    message: MATERIALS_OPEN.includes(ctx.project.status)
      ? 'Materials can only change on a paid casting.'
      : 'Materials can no longer change for this project.',
  });
}
