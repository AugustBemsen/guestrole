import { useLegalInfo } from '@guestrole/queries';
import { LEGAL_DOCUMENTS, LEGAL_FINAL, type LegalDocumentSlug } from '@guestrole/shared';
import { Card, Container, CopyButton } from '@guestrole/ui';
import { PlainPage } from '../../app/public/plain-page';
import { LEGAL_LABELS } from '../../app/public/links';
import { LEGAL_CONTENT } from './legal-content';

/** What each page covers, under its title (Figma lead lines, without the draft wording). */
const LEADS: Record<LegalDocumentSlug, string> = {
  terms: 'The rules and responsibilities for creators and fans using GuestRole.',
  privacy:
    'How GuestRole collects, uses, and protects account details, purchase information, and casting materials.',
  refunds:
    'How cancellations, unfulfilled roles, gifts, and refund requests are handled on GuestRole.',
  guidelines:
    'GuestRole is built to help creators deliver extraordinary experiences for their fans. These guidelines are designed to protect creators, participants and the integrity of every production.',
};

const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** W05 to W08: one policy page, text from content/legal/<slug>.mdx. */
export function LegalPage({ slug }: { slug: LegalDocumentSlug }) {
  const doc = LEGAL_DOCUMENTS.find((d) => d.slug === slug)!;
  const { sections } = LEGAL_CONTENT[slug];
  const title = LEGAL_LABELS[slug];
  const supportEmail = useLegalInfo().data?.supportEmail;

  return (
    <PlainPage current={`/legal/${slug}`}>
      <Container className="flex flex-col gap-6 py-12">
        <div className="flex max-w-intro flex-col gap-2">
          <h1 className="text-title text-ink">{title}</h1>
          <p className="text-body text-ink-muted">
            {LEADS[slug]}
            {!LEGAL_FINAL &&
              ' This is a draft under legal review. Final wording will be published before launch.'}
          </p>
          <p className="text-label text-ink-muted">
            {LEGAL_FINAL ? '' : 'Draft · '}Version {doc.version} · Effective{' '}
            {DATE.format(new Date(doc.effectiveDate))}
          </p>
        </div>

        <div className="grid items-start gap-6 md:grid-cols-3">
          <Card tone="muted" as="nav" aria-label="Contents" className="p-4 md:sticky md:top-6">
            <h2 className="pb-2 text-label text-ink">Contents</h2>
            <ol className="flex flex-col gap-1">
              {sections.map((section, i) => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="text-small text-ink-muted hover:text-ink">
                    {i + 1}. {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </Card>

          <div className="flex flex-col gap-6 md:col-span-2">
            {sections.map((section, i) => (
              <section key={section.id} id={section.id} className="flex scroll-mt-6 flex-col gap-2">
                <h2 className="text-heading text-ink">
                  {i + 1}. {section.title}
                </h2>
                {section.paragraphs.map((paragraph, j) => (
                  <p key={j} className="text-body text-ink-muted">
                    {paragraph}
                  </p>
                ))}
              </section>
            ))}

            {supportEmail && (
              <div className="border-t border-line pt-5">
                <Card tone="muted" className="flex flex-col gap-2 p-4">
                  <h2 className="text-subheading text-ink">Need help?</h2>
                  <p className="flex flex-wrap items-center gap-2 text-body text-ink-muted">
                    Email us at
                    <a href={`mailto:${supportEmail}`} className="text-ink underline">
                      {supportEmail}
                    </a>
                    <CopyButton value={supportEmail} aria-label="Copy support email" />
                  </p>
                </Card>
              </div>
            )}
          </div>
        </div>
      </Container>
    </PlainPage>
  );
}
