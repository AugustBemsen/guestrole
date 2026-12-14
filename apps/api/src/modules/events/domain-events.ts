import type { EntityManager } from 'typeorm';
import { DomainEvent } from './entities/domain-event.entity';

/** Event types. Keep in sync with consumers (emails, admin). */
export const ProjectEvent = {
  Published: 'project.published',
  CastingFinished: 'project.casting_finished',
  Released: 'project.released',
  Cancelled: 'project.cancelled',
  /** A live project's release estimate moved (GR-9 editor): P07 to the cast (GR-27). */
  EstimateChanged: 'project.estimate_changed',
  DraftDeleted: 'project.draft_deleted',
} as const;
export type ProjectEvent = (typeof ProjectEvent)[keyof typeof ProjectEvent];

export const OrderEvent = {
  /** Verified payment: F01 to the fan (G01 to a gift buyer), C-E06 (sold) to the creator. */
  Paid: 'order.paid',
  /** Checkout completed with a delayed payment method: F02. */
  PaymentProcessing: 'order.payment_processing',
  /** Session expired or payment failed after a session started: F03. */
  PaymentNotCompleted: 'order.payment_not_completed',
  /** Paid after the spot was gone: admin alert (A-ALERT); refunded automatically. */
  LatePayment: 'order.late_payment',
  /** Refund created on Stripe: X07. */
  RefundInitiated: 'order.refund_initiated',
  /** Refund confirmed by Stripe (charge.refunded): X08. */
  RefundConfirmed: 'order.refund_confirmed',
  /** The buyer asked F07 to email the gift links again: G01 (GR-29). */
  GiftLinksResent: 'order.gift_links_resent',
  /** Refund refused by Stripe or out of retries: X09 to the buyer and an admin alert (GR-27). */
  RefundFailed: 'order.refund_failed',
  /** The recipient verified their email on the claim link (GR-30): G02 to the buyer. */
  GiftClaimed: 'order.gift_claimed',
  /** The recipient's consent and required photos are in (GR-30): G07 to them, C-E07 to the creator. */
  GiftMaterialsSubmitted: 'order.gift_materials_submitted',
  /** Support reissued the gift links (GR-32): G10 to the buyer with the new links. */
  GiftLinksReissued: 'order.gift_links_reissued',
} as const;
export type OrderEvent = (typeof OrderEvent)[keyof typeof OrderEvent];

export const ParticipantEvent = {
  /** A cast member added or replaced a photo on their casting page: C-E07 to the creator. */
  MaterialsUpdated: 'participant.materials_updated',
  /** A fan asked for a fresh casting page link: F04. */
  CastLinkRequested: 'participant.cast_link_requested',
  /** The creator asked for replacements (GR-21): P01 with the cast link. */
  ReplacementRequested: 'participant.replacement_requested',
  /** A request still open after REPLACEMENT_REMINDER_DAYS: P02. */
  ReplacementReminder: 'participant.replacement_reminder',
  /** The fan submitted the replacements: P03 to the fan, C-E07 to the creator. */
  ReplacementFulfilled: 'participant.replacement_fulfilled',
  /** The malware scan rejected an upload (GR-39): F08 asks the fan to upload that file again. */
  MaterialRejected: 'participant.material_rejected',
} as const;
export type ParticipantEvent = (typeof ParticipantEvent)[keyof typeof ParticipantEvent];

/** Records an event inside the caller's transaction (outbox pattern). */
export function recordEvent(
  em: EntityManager,
  type: string,
  aggregateType: string,
  aggregateId: string,
  payload: Record<string, unknown> = {},
): Promise<DomainEvent> {
  return em.getRepository(DomainEvent).save({ type, aggregateType, aggregateId, payload });
}
