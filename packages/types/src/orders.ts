/** F06 states (GR-15). `refunding` is a late payment whose spot was gone; it is refunded automatically. */
export type OrderViewStatus = 'pending' | 'paid' | 'failed' | 'refunding' | 'refunded' | 'disputed';

/** `GET /api/orders/:id/status?t=…`: needs the order view token from the success URL or F01 email. */
export interface OrderStatusView {
  orderId: string;
  orderRef: string;
  status: OrderViewStatus;
  role: string;
  project: string | null;
  creator: string;
  promisedAppearance: string | null;
  releaseEstimate: string | null;
  amountCents: number;
  currency: string;
  /** Role page to link back to on failure: `/{slug}/{projectShortId}/roles/{roleId}`. */
  castingPath: string;
}
