# Beta checklist (GR-35)

For Nai, to run the pilot with the first creators. The beta runs with **Stripe in test mode**: nobody pays real
money and no creator receives real payouts. Fans pay with Stripe's test cards. Switching to real money is a
separate step with its own list: [go-live.md](go-live.md).

Production: web `https://<domain>`, API `https://api.<domain>` (filled in after the first deploy, also on the
sprint hub).

## Before the first invite

- [ ] Production deployed and the smoke check passed ([deploy.md](deploy.md))
- [ ] The manual smoke test below passed, recorded as a short screen capture
- [ ] Database restore tested once ([runbook.md](runbook.md) "Backups")
- [ ] Uptime monitor on `/api/health` and `/api/health/jobs` alerting Daniel
- [ ] Admin account for Daniel (and Nai if she handles support)
- [ ] Support inbox (`SUPPORT_EMAIL`) read every day
- [ ] Legal pages live (GR-33): terms, privacy, refund policy

## Manual smoke test on production

One pass, about 20 minutes, two browsers (one normal, one private window). Record the screen.

1. **Register a creator** with a real inbox you can read. Open the verification email and verify.
2. **Profile**: set a name, a photo and the public URL.
3. **Stripe**: start payouts setup. In test mode Stripe shows a test onboarding: use its test data (phone
   `000 000 0000`, SMS code `000000`, SSN `000000000`, test bank account `000123456789`, routing `110000000`).
   Back in the studio, payouts show as ready.
4. **Create and publish** a project with a role of 2 spots.
5. **Buy as a fan** (private window): open the role page, upload a selfie, accept consent, pay with card
   `4242 4242 4242 4242`, any future date, any CVC. The confirmation page shows the order; the confirmation email
   arrives with the casting link.
6. **Declined card**: a second fan pays with `4000 0000 0000 0002`. Payment fails; the spot is still on sale.
7. **Gift**: buy the second spot as a gift for another inbox you can read. Claim it from the gift email, verify
   with the code, upload a selfie, consent.
8. **Materials**: as the creator, open materials. Both cast members show with their photos; download the ZIP.
9. **Finish casting**, then send a cast update. Both cast members get it.
10. **Release** with a link. The cast gets the release email.
11. Check `https://api.<domain>/api/health/jobs`: every job green.

Record:

| Date | By  | Result | Recording |
| ---- | --- | ------ | --------- |
|      |     |        |           |

## Onboarding a pilot creator

1. Send them the sign-up link `https://<domain>` and a short note: it is a beta, payments are test payments, and
   fans use test card `4242 4242 4242 4242`.
2. On a call, walk through: profile, payouts setup (test data above), first project, one role, publish.
3. Ask them to buy one spot themselves as a fan, so they see the fan side.
4. Share their public page with a few friendly fans.
5. Check in after the first purchase and after release. Note every confusion in the beta feedback log.

## Known issues and limits

- **Test payments only.** No real money moves. Payouts are recorded in the admin tools, not paid.
- **Creators must be in the United States** for payouts (Stripe Connect, decision 0001).
- **Policy emails are off** until the refund policy is approved (GR-18): the cancellation and refund-policy
  emails (G03, G05, X01 to X04, P08) are not sent.
- **No virus scan** on uploads. Files are type-checked, size-limited, private, and only shown through short-lived
  links. Scanning comes before the public launch.
- **Partial refunds** from the admin tools reduce the creator's earnings by the refunded amount (open product
  question from GR-32).
- **Screens in progress**: some web screens may still be in progress at beta start. Check with Daniel before an
  onboarding call.
- Mystery Gifting is in the beta. If it is cut later, gift buttons disappear (`GIFTS_ENABLED=false`) and paid gifts
  still work.

## Support process

1. Every request comes to the support inbox. Reply within one working day.
2. Look the person up in the admin tools (search by email, order reference or project).
3. Common fixes in the admin tools: resend a casting link, reissue gift links, refund an order, cancel a project.
   Every action asks for a reason and is logged.
4. Anything about money, a stuck order or an error goes to Daniel with the order reference. Daniel also receives
   automatic alerts for failed webhooks, refunds, disputes and server errors.
5. Never ask a fan for their photos or card details by email.

Daniel's guide to each alert: [runbook.md](runbook.md).

## Switching to live money

Not part of the beta. The full list, with owners, is in [go-live.md](go-live.md): P0 decisions closed, legal copy
approved, live Stripe account and keys, live webhooks, final emails, and a live smoke test with a real card and an
immediate refund.
