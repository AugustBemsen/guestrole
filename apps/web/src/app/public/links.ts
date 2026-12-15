import { LEGAL_DOCUMENTS } from '@guestrole/shared';

/**
 * Where the homepage links go. The studio (sign-up, log-in), support and legal
 * pages are later tickets, so these are plain paths rather than typed router
 * links; switch them to <Link> once those routes exist.
 */
export const HOME_LINKS = {
  signUp: '/signup',
  logIn: '/login',
  howItWorks: '/#how-it-works',
  pricing: '/#pricing',
  support: '/support',
  findCasting: '/find-casting',
} as const;

// The footer copy in Figma differs slightly from the documents' own titles.
export const LEGAL_LABELS: Record<(typeof LEGAL_DOCUMENTS)[number]['slug'], string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  refunds: 'Refund & Cancellation Policy',
  guidelines: 'Creator & Content Guidelines',
};

/** Footer legal links, in the order the design lists them (W05 to W08). */
export const LEGAL_LINKS = LEGAL_DOCUMENTS.map((doc) => ({
  href: `/legal/${doc.slug}`,
  label: LEGAL_LABELS[doc.slug],
}));
