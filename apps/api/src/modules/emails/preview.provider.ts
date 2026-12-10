import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { EmailProvider, type OutgoingEmail } from './email.provider';

/**
 * Dev and test provider: writes each email as an .html file (open it in a
 * browser) instead of sending. Logs the file path, never the address. For
 * live template editing use the React Email preview: pnpm --filter
 * @guestrole/emails dev.
 */
export class PreviewEmailProvider extends EmailProvider {
  readonly name = 'preview';
  private readonly logger = new Logger('EmailPreview');
  /** Last emails in memory, so tests can read links out of them. */
  readonly outbox: (OutgoingEmail & { id: string })[] = [];

  constructor(private readonly dir: string | null) {
    super();
  }

  async send(email: OutgoingEmail): Promise<{ id: string }> {
    const id = `preview_${randomUUID()}`;
    this.outbox.push({ ...email, id });
    if (this.outbox.length > 200) this.outbox.shift();
    if (this.dir) {
      await mkdir(this.dir, { recursive: true });
      const file = join(
        this.dir,
        `${new Date().toISOString().replace(/[:.]/g, '-')}-${email.template}.html`,
      );
      await writeFile(file, email.html);
      // Template only: subjects can carry names.
      this.logger.log(`${email.template} written to ${file}`);
    }
    return { id };
  }
}
