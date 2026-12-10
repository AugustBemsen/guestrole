# Decision log (GR-1)

One row per decision. **Decided** rows are settled. **Default in code** rows are built with the stated default,
so changing the answer means changing the named constant or doc. **Open** rows still need an answer. P0 rows block
taking live money and are due by **Fri 18 Dec 2026** (GR-18 tracks them). Owners: Nai (product, policy, legal) and
Daniel (technical, Stripe). Longer write-ups go in `decisions/NNNN-*.md`.

Sources: Q1 to Q19 from the [core flow screen spec](https://claude.ai/artifact/V5TGewnbDtaNhN98A5hh3s) section 9;
P0 and P1 blocks from Build Reference section 05; team rules from 9 Dec.

## Technical and team decisions

| ID  | Decision                                                                                                       | Owner  | Date   | Status                                                |
| --- | -------------------------------------------------------------------------------------------------------------- | ------ | ------ | ----------------------------------------------------- |
| D1  | Stack in [architecture.md](architecture.md): NestJS REST with CRUD filters, Postgres, React, pnpm monorepo     | Daniel | 9 Dec  | Decided                                               |
| D2  | No Swagger/OpenAPI; Bruno collection is the API documentation                                                  | Daniel | 9 Dec  | Decided                                               |
| D3  | Money as integer cents plus currency; USD only at launch                                                       | Daniel | 9 Dec  | Decided                                               |
| D4  | Ids are UUIDs (`gen_random_uuid()`); public links use slug + 8-character `short_id`                            | Daniel | 9 Dec  | Decided                                               |
| D5  | Stripe Connect Express, separate charges and transfers ([0001](decisions/0001-stripe-connect-charge-model.md)) | Daniel | 9 Dec  | Proposed: needs the manual test-mode run and sign-off |
| D6  | Fans never have accounts; every fan email carries a signed `/cast/{token}` link                                | Team   | 9 Dec  | Decided                                               |
| D7  | Only the selfie is required at casting; other photos optional                                                  | Team   | 9 Dec  | Decided                                               |
| D8  | Creators can add spots to a role while casting is open (never remove)                                          | Team   | 9 Dec  | Decided                                               |
| D9  | Mystery Gifting ships at launch                                                                                | Team   | 9 Dec  | Decided                                               |
| D10 | Refunded spots go back on sale                                                                                 | Daniel | 9 Dec  | Decided                                               |
| D11 | One Baseline migration until the first production deploy, then additive migrations                             | Daniel | 10 Dec | Decided                                               |
| D12 | Every PR review comment is a standing rule for all PRs                                                         | Daniel | 10 Dec | Decided                                               |

## Flow questions (Q1 to Q19)

| ID  | Question                                                                   | Options                           | Owner | Due    | Status                        | Outcome or default                                                                                                              |
| --- | -------------------------------------------------------------------------- | --------------------------------- | ----- | ------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Stripe onboarding in C06 or only at publish?                               | C06 / at publish                  | Nai   | 18 Dec | Default in code               | Optional from C06, required at publish (publish blocker `stripe_not_ready`)                                                     |
| Q2  | Does C08 autosave; one page or steps?                                      | Autosave yes/no; page / steps     | Nai   | 18 Dec | Default in code               | API saves partial drafts (`PATCH`), so autosave works; layout follows Figma                                                     |
| Q3  | Casting page URL pattern; does it change when the slug changes?            | slug + id / slug + title          | Nai   | 18 Dec | Default in code               | `/{slug}/{shortId}`; old slugs redirect ([casting-page.md](casting-page.md))                                                    |
| Q4  | Which project fields change after publish; can closing time be extended?   | –                                 | Nai   | 18 Dec | Default in code               | Description, artwork, release estimate; `closesAt` only later (`PROJECT_FIELDS_EDITABLE_WHEN_LIVE`)                             |
| Q5  | Mystery secrecy check: manual or automatic; who reviews media?             | Manual / automatic / review queue | Nai   | 18 Dec | Default in code               | Manual confirmation by the creator plus automatic role-name check on text; no review queue ([cast-updates.md](cast-updates.md)) |
| Q6  | At casting close: live checkouts, unclaimed gifts, incomplete materials?   | –                                 | Nai   | 18 Dec | Default in code               | Checkouts expired and spots freed; gifts and materials stay outstanding ([finish-casting.md](finish-casting.md))                |
| Q7  | What counts as "fulfilment requirements met" before Release?               | –                                 | Nai   | 18 Dec | Default in code               | Creator confirms every paid cast member appears as promised (`confirmAppearances`)                                              |
| Q8  | Does the gift buyer get the release link?                                  | Yes / no                          | Nai   | 18 Dec | Default in code               | Yes, for claimed gifts (P10)                                                                                                    |
| Q9  | On cancellation, full refunds including fees?                              | Full / net of Stripe fee          | Nai   | 18 Dec | Default in code               | Full (`CANCELLATION_REFUND = 'full'`). **P0**                                                                                   |
| Q10 | When does money reach the creator; what does C10 show before?              | –                                 | Nai   | 18 Dec | Open (**P0**)                 | C10 shows pending / eligible / paid; eligible = release + `REVIEW_WINDOW_DAYS` (7, placeholder). Payout timing is GR-18         |
| Q11 | Account deletion with active commitments?                                  | Block / allow with handover       | Nai   | 18 Dec | Default in code               | Blocked by active project, refunds in progress or open disputes; otherwise support deletes by hand                              |
| Q12 | Public Watch Video action on a released F01?                               | Yes / no                          | Nai   | 18 Dec | Open (**P0**, video delivery) | Not built: released page shows the state only                                                                                   |
| Q13 | Retention of abandoned (unpaid) uploads?                                   | –                                 | Nai   | 18 Dec | Default in code               | 7 days without activity (`ABANDONED_UPLOAD_RETENTION_DAYS`). **P0** privacy                                                     |
| Q14 | Casting pass in MVP?                                                       | Yes / no                          | Nai   | –      | Decided                       | After beta (GR-37)                                                                                                              |
| Q15 | Deadlines for replacements and initial gift materials?                     | –                                 | Nai   | 18 Dec | Default in code               | Replacement open 7 days, reminder day 3 (`REPLACEMENT_TTL_DAYS`); gift claim 30 days (`GIFT_CLAIM_TTL_DAYS`). **P0**            |
| Q16 | Gift buyer enters recipient email, or only shares the claim link?          | –                                 | Nai   | 18 Dec | Default in code               | Buyer shares the claim link; recipient email optional                                                                           |
| Q17 | How does the buyer get back to F07?                                        | –                                 | Nai   | 18 Dec | Default in code               | Management link in the G01 email only                                                                                           |
| Q18 | Can a buyer change recipient or revoke; refund for declined/expired gifts? | –                                 | Nai   | 18 Dec | Open (**P0** gifts)           | Buyer can't change or revoke (admin can revoke and reissue links); declined/expired refund policy undecided                     |
| Q19 | How much of the role a gift recipient sees for informed consent?           | –                                 | Nai   | 18 Dec | Default in code               | Short creator-written disclosure per role (`roles.recipient_disclosure`), never the role name. **P0** privacy                   |

## Before live money (Build Reference section 05)

| ID   | Block                        | Covers                                                                                                                                                       | Owner              | Due                  | Status | Notes                                                                                             |
| ---- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | -------------------- | ------ | ------------------------------------------------------------------------------------------------- |
| P0-1 | Payments                     | Countries, account type, liability, transfer timing, reserves, payout/hold limits, fees and refunds, taxes, chargebacks                                      | Daniel             | 18 Dec               | Open   | D5 proposes US only, Express, SCT; pay-after-fulfilment is possible (2-year hold limit in the US) |
| P0-2 | Fulfilment and refunds       | Appearance evidence, review and issue process, creator deadlines, refund eligibility, fee refunds, statutory rights                                          | Nai                | 18 Dec               | Open   | Placeholders: 7-day review window, Q7, Q9                                                         |
| P0-3 | Gift and materials deadlines | Claim expiry, declined/unclaimed gifts, submission windows, incomplete gifts at close/release, replacement deadlines, reissued links                         | Nai                | 18 Dec               | Open   | Placeholders: Q6, Q15, Q18                                                                        |
| P0-4 | Privacy and AI               | Consent wording, age checks, recipient disclosure, controller/processor duties, storage region, retention and deletion of photos, voice and trained likeness | Nai (legal review) | 18 Dec               | Open   | Placeholders: Q13, Q19; policy text in `content/legal` is draft (GR-33)                           |
| P0-5 | Video delivery               | External host guarantees, viewing rights, release evidence, broken links and issue reports, public Watch Video                                               | Nai                | 18 Dec               | Open   | Q12                                                                                               |
| P1-1 | Operations                   | Support inbox, sender domain, deliverability, update cadence, moderation and abuse reports, deletion with commitments, reservation expiry, time zones        | Daniel             | Before beta (28 Dec) | Open   | `SUPPORT_EMAIL`, `EMAIL_FROM` are config; reservation 30 min; Q11 default                         |
| P1-2 | Product and design audit     | Figma variants, photo component, custom fields, terminology, email screens, branding, routing                                                                | Nai                | Before beta (28 Dec) | Open   | GR-28 Figma pass                                                                                  |

## Still open from the plan

- Working days 24 to 26 Dec (the plan assumes week 3 is about 3 days). Owner: Daniel.
- Creator countries at launch (the plan assumes US only, see P0-1). Owner: Nai.
