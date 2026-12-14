export interface OutgoingEmail {
  from: string;
  /** SUPPORT_EMAIL (GR-33): replies reach the support inbox, not the no-reply sender. */
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Passed to the provider so its own retries cannot double send. */
  idempotencyKey: string;
  template: string;
}

/** Thrown by a provider. `retryable` for 5xx and network errors, not for 4xx. */
export class EmailProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export abstract class EmailProvider {
  abstract readonly name: string;
  /** Returns the provider's message ID. */
  abstract send(email: OutgoingEmail): Promise<{ id: string }>;
}
