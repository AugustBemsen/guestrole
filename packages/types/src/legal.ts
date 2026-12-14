/** One policy page (W05 Terms, W06 Privacy, W07 Refunds, W08 Guidelines). */
export interface LegalDocument {
  slug: 'terms' | 'privacy' | 'refunds' | 'guidelines';
  screen: 'W05' | 'W06' | 'W07' | 'W08';
  title: string;
  /** The version a creator (C01) or fan (F04) accepts; stored on their record. */
  version: string;
  /** ISO date (YYYY-MM-DD). */
  effectiveDate: string;
  /** Web route of the page. */
  path: string;
  /** Show the "Draft, under legal review" banner. */
  draft: boolean;
}

/** `GET /api/legal` (GR-33): footer links, page versions and the support address. */
export interface LegalInfo {
  /** False until legal review signs off the final wording. */
  legalFinal: boolean;
  /** Shown in the footer, on 404 and expired-link pages, and in every email. */
  supportEmail: string;
  documents: LegalDocument[];
}
