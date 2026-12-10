# Legal pages and support inbox (GR-33)

## Policy pages

| Screen | Page                           | Text                           | Version constant (`packages/shared`) | Accepted at         |
| ------ | ------------------------------ | ------------------------------ | ------------------------------------ | ------------------- |
| W05    | Terms of Service               | `content/legal/terms.mdx`      | `TERMS_VERSION`                      | C01 sign-up         |
| W06    | Privacy Policy                 | `content/legal/privacy.mdx`    | `PRIVACY_VERSION`                    | shown, not accepted |
| W07    | Refunds and Cancellation       | `content/legal/refunds.mdx`    | `REFUND_POLICY_VERSION`              | F04 fan consent     |
| W08    | Creator and Content Guidelines | `content/legal/guidelines.mdx` | `GUIDELINES_VERSION`                 | C01 sign-up         |

- Each MDX file's front matter (`slug`, `screen`, `title`, `version`, `effectiveDate`, `draft`) must match
  `LEGAL_DOCUMENTS` in `packages/shared/src/config.ts`. A unit test (`modules/legal/legal-content.spec.ts`) fails
  on any drift, a missing file or an extra one.
- The copy is a placeholder. Specialist legal review replaces it before live money; Nai owns the wording.
- `LEGAL_FINAL` (shared config) stays `false` until that review signs off. While it is false every page shows the
  "Draft, under legal review" banner (`draft: true` in the API).
- Changing a policy: edit the MDX, bump its version constant and the front matter together, update
  `effectiveDate`. New sign-ups and consents record the new version; old records keep theirs. The client never
  chooses the version: the API writes the constant (register rejects a client-sent version with 400).

## API

`GET /api/legal` (public, cached 5 minutes) returns `LegalInfo`: `legalFinal`, `supportEmail` and the four
documents with version, effective date, web path and draft flag. Web: `useLegalInfo()` for the footer, the
W05 to W08 pages, 404 and expired-link pages (support address), and next to the C01 and F04 checkboxes.

## Support inbox

`SUPPORT_EMAIL` (required in production, see `config/production-env.ts`) is:

- the `Reply-To` of every email, with `EMAIL_FROM` as the no-reply sender;
- printed in every email's footer;
- returned by `GET /api/legal` for the web footer and error pages;
- where account-deletion requests (A-DEL) go.

Forwarding the address to an inbox Nai and Daniel read is a DNS / mail-provider step at deploy time
(`docs/go-live.md`), not code.
