import type { OrderViewStatus } from './orders';

/** Gift claim states (GR-29, GR-30). `expired` once an unclaimed gift is past `claimExpiresAt`. */
export type GiftClaimStatus = 'unclaimed' | 'claimed' | 'expired' | 'declined' | 'revoked';

/**
 * `POST /api/gifts/checkout` body (F05 gift variant, GR-29). Price, spot and commission come from the
 * server. Generate `checkoutKey` (a UUID) once per form: a double submit or a return from Stripe reuses
 * the same checkout. The answer is a `CheckoutResult`: redirect to `url`.
 */
export interface GiftCheckoutInput {
  checkoutKey: string;
  roleId: string;
  buyerName: string;
  buyerEmail: string;
  recipientName: string;
  /** Optional: the buyer shares the claim link themselves. */
  recipientEmail?: string | null;
  /** Up to 300 characters, shown to the recipient on the claim page. */
  message?: string | null;
  /** Must be `true`: the recipient verifies their email, consents and uploads their own photos. */
  acknowledged: boolean;
}

/** `POST /api/gifts/checkout/cancel` after Stripe sends the buyer back with `?cancelled=1&k={checkoutKey}`. */
export interface GiftCheckoutCancelInput {
  checkoutKey: string;
}

/** `GET /api/gifts/manage/:token` (F07). Never shows the recipient's email, photos or casting page. */
export interface GiftManageView {
  orderRef: string;
  role: string;
  project: string | null;
  creator: string;
  projectStatus: string;
  recipientName: string | null;
  message: string | null;
  claimStatus: GiftClaimStatus;
  claimExpiresAt: string | null;
  /** The recipient's photos and consent are complete. */
  materialsReady: boolean;
  payment: OrderViewStatus;
  /** Only while the gift can still be claimed. */
  claimUrl: string | null;
  amountCents: number;
  currency: string;
  /** When "Resend email" works again; null when it works now. */
  resendAvailableAt: string | null;
}

/** `POST /api/gifts/manage/:token/resend`. `sent: false` means the hourly limit applies. */
export interface GiftResendResult {
  sent: boolean;
  resendAvailableAt: string;
}

/**
 * Gift error codes: `gifts_disabled` (404), `link_invalid` (404), `gift_not_active` (409), plus the
 * checkout codes in `CheckoutErrorCode`.
 */
export type GiftErrorCode = 'gifts_disabled' | 'link_invalid' | 'gift_not_active';
