import { Inject, Injectable } from '@nestjs/common';
import { LEGAL_DOCUMENTS, LEGAL_FINAL } from '@guestrole/shared';
import { EMAIL_CONFIG, type EmailConfig } from '../emails/email.config';

/** Mirrors `LegalInfo` in packages/types. */
export interface LegalInfo {
  legalFinal: boolean;
  supportEmail: string;
  documents: {
    slug: string;
    screen: string;
    title: string;
    version: string;
    effectiveDate: string;
    path: string;
    draft: boolean;
  }[];
}

/**
 * GR-33: what the web app needs for the footer, the W05 to W08 pages and the consent checkboxes (C01, F04):
 * each policy's version and effective date, whether the wording is still a draft, and the support address.
 * The page text itself is `content/legal/<slug>.mdx`, bundled by the web app.
 */
@Injectable()
export class LegalService {
  constructor(@Inject(EMAIL_CONFIG) private readonly emailConfig: EmailConfig) {}

  info(): LegalInfo {
    return {
      legalFinal: LEGAL_FINAL,
      supportEmail: this.emailConfig.supportEmail,
      documents: LEGAL_DOCUMENTS.map((d) => ({
        slug: d.slug,
        screen: d.screen,
        title: d.title,
        version: d.version,
        effectiveDate: d.effectiveDate,
        path: `/legal/${d.slug}`,
        draft: !LEGAL_FINAL,
      })),
    };
  }
}
