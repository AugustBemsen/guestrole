/** `POST /api/checkout` (F05, GR-14). Redirect the browser to `url`. */
export interface CheckoutResult {
  orderId: string;
  url: string;
  /** When the hold on the spot ends on Stripe's side (ISO date). */
  expiresAt: string;
  /** True when an open Stripe session was reused. */
  reused: boolean;
}

/**
 * Error codes from checkout: `sold_out` (409, link back to F01), `project_closed` (409),
 * `draft_incomplete` (422, with `completeness`), `checkout_in_progress`, `payment_processing`,
 * `already_paid` (409, with `orderId`), `payment_provider_error` (502, retry).
 */
/** `POST /api/checkout/cancel`. */
export interface CancelCheckoutResult {
  released: boolean;
  /** Stripe already took the payment (another tab): show "payment processing", not Pay. */
  paymentProcessing?: boolean;
  orderId?: string;
}

export type CheckoutErrorCode =
  | 'sold_out'
  | 'role_unavailable'
  | 'project_closed'
  | 'draft_incomplete'
  | 'checkout_in_progress'
  | 'payment_processing'
  | 'already_paid'
  | 'payment_provider_error';
