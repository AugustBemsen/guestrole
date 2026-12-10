/** Who a cast update goes to: the whole cast, or roles (every spot, or some spot numbers). Never people. */
export type UpdateAudience =
  { type: 'all' } | { type: 'selected'; roles: { roleId: string; spots?: number[] | null }[] };

export type UpdateStatus = 'awaiting_media' | 'sending' | 'sent';
export type UpdateMediaKind = 'image' | 'clip';

/** A cast update in the C12 history (GR-22). */
export interface CastUpdate {
  id: string;
  status: UpdateStatus;
  body: string;
  audience: UpdateAudience;
  /** For example `All cast` or `Secret Villain #1, #3 · Getaway Driver`. */
  audienceLabel: string;
  media: { kind: UpdateMediaKind; mime: string } | null;
  mysteryConfirmed: boolean;
  sentAt: string | null;
  recipientCount: number;
  /** Failed ones were retried 5 times; skipped ones left the cast (refund) before sending. */
  deliveries: { pending: number; sent: number; failed: number; skipped: number };
  createdAt: string;
}

/** C12 audience picker. */
export interface UpdateAudienceOptions {
  total: number;
  /** Show the "doesn't reveal the role" checkbox (required) when the audience includes a gift recipient. */
  hasGiftRecipients: boolean;
  roles: {
    roleId: string;
    name: string;
    spots: { spotNumber: number; label: string; isGift: boolean }[];
  }[];
}

/**
 * `POST /projects/:id/updates`: `{ idempotencyKey, body (≤2000), audience, mysteryConfirmed?, media? }`.
 * Image: jpeg, png, webp up to 10 MB. Clip: mp4 up to 100 MB. Errors: 422 `mystery_confirmation_required`,
 * `unknown_role`, `unknown_spot`, `no_recipients`, `unsupported_media`, `media_too_large`,
 * `file_type_mismatch` (confirm); 409 `updates_locked` (not casting open or in production).
 */
export interface CreateCastUpdateInput {
  idempotencyKey: string;
  body: string;
  audience: UpdateAudience;
  mysteryConfirmed?: boolean;
  media?: { mime: string; sizeBytes: number } | null;
}

/** A 5-minute inline link to an update's media. */
export interface UpdateMediaLink {
  kind: UpdateMediaKind;
  mime: string;
  url: string;
  expiresAt: string;
}

/**
 * `/u/{token}` (P05/P06 media link, 30 days). 401 `link_invalid`, 410 `link_expired` (with `supportEmail`),
 * 403 `not_cast` (refunded or project cancelled).
 */
export interface UpdateMediaView {
  creator: string;
  project: string | null;
  body: string;
  sentAt: string | null;
  media: UpdateMediaLink;
  supportEmail: string;
}
