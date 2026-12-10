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

/** F08 states of `/claim/{token}`. An unknown, reissued or never-paid link is 404 `link_invalid` instead. */
export type ClaimState = 'valid' | 'claimed' | 'expired' | 'declined' | 'revoked' | 'cancelled';

/** The mystery role card (GR-30). Never the role's name, artwork, description, price or ID. */
export interface MysteryCard {
  project: {
    title: string | null;
    artworkUrl: string | null;
    releaseEstimate: string | null;
    disclosures: { aiGeneration: boolean; modelTraining: boolean };
  };
  creator: { displayName: string };
  role: {
    /** The creator's consent-safe summary, or null. */
    disclosure: string | null;
    /** What the recipient will provide. */
    slots: { slot: string; label: string; kind: string; required: boolean }[];
  };
  consentRequirements: { training: boolean; voice: boolean; refundPolicy: boolean };
}

/** `GET /api/claim/:token` (F08). */
export interface ClaimView {
  state: ClaimState;
  recipientName: string | null;
  /** The buyer's name and note. */
  from: string | null;
  message: string | null;
  claimExpiresAt: string | null;
  /** Only when `state` is `valid`. */
  card: MysteryCard | null;
  supportEmail: string;
}

/** `POST /api/claim/:token/start`: sends G06 (6-digit code and a button). */
export interface ClaimStartInput {
  name: string;
  email: string;
}

export interface ClaimStartResult {
  sent: true;
  expiresAt: string;
}

/** `POST /api/claim/:token/verify`: the code, or `linkToken` from the `v` query value of G06's button. */
export type ClaimVerifyInput = { code: string } | { linkToken: string };

/** The gift is claimed. Continue on `/cast/{castToken}` (F04 gift variant); G07 repeats the link later. */
export interface ClaimVerifyResult {
  castToken: string;
  castPath: string;
}

/**
 * Claim errors: 404 `link_invalid`; 409 `already_claimed`, `claim_expired`, `gift_declined`, `gift_revoked`,
 * `gift_cancelled`; 429 `too_many_codes`; 422 `code_invalid` (with `attemptsLeft`); 410 `code_locked` or
 * `code_expired` (ask for a new code).
 */
export type ClaimErrorCode =
  | 'link_invalid'
  | 'already_claimed'
  | 'claim_expired'
  | 'gift_declined'
  | 'gift_revoked'
  | 'gift_cancelled'
  | 'too_many_codes'
  | 'code_invalid'
  | 'code_locked'
  | 'code_expired';
