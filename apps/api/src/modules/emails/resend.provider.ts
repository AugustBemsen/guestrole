import { EmailProvider, EmailProviderError, type OutgoingEmail } from './email.provider';

/** Resend (https://resend.com/docs/api-reference/emails/send-email) over plain fetch. */
export class ResendEmailProvider extends EmailProvider {
  readonly name = 'resend';

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = 'https://api.resend.com',
  ) {
    super();
  }

  async send(email: OutgoingEmail): Promise<{ id: string }> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': email.idempotencyKey,
        },
        body: JSON.stringify({
          from: email.from,
          to: [email.to],
          ...(email.replyTo ? { reply_to: email.replyTo } : {}),
          subject: email.subject,
          html: email.html,
          text: email.text,
          tags: [{ name: 'template', value: email.template.replace(/[^A-Za-z0-9_-]/g, '_') }],
        }),
      });
    } catch (err) {
      throw new EmailProviderError(`Resend request failed: ${(err as Error).message}`, true);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new EmailProviderError(
        `Resend ${res.status}: ${body.slice(0, 300)}`,
        res.status >= 500,
      );
    }
    const { id } = (await res.json()) as { id: string };
    return { id };
  }
}
