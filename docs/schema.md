# Database schema

Postgres 16, created only by the TypeORM migrations in `apps/api/migrations`. Columns are `snake_case`
in SQL and `camelCase` in the entities. Every table has a UUID primary key (`gen_random_uuid()`) and
`created_at` / `updated_at` (`timestamptz`), except `stripe_events` (keyed by the Stripe event ID) and
`admin_audit_log` (append only, no `updated_at`). Tables a user can remove also have `deleted_at`
(soft delete). Enum values come from `packages/shared/src/enums.ts`.

Money is always an integer number of cents plus a `currency` (`usd`). Columns marked _private_ are
`select: false` in the entity and must never be exposed by a CRUD controller.

## Relationships

```mermaid
erDiagram
  users ||--o| creators : "has profile"
  creators ||--o{ projects : runs
  projects ||--o{ roles : has
  roles ||--|{ spots : "sold as"
  roles ||--o{ orders : "bought in"
  spots ||--o{ orders : "held by (one live)"
  roles ||--o{ participants : "cast as"
  orders ||--o| participants : "appears in video"
  orders ||--o| gifts : "may be a gift"
  participants ||--o{ consents : gives
  participants ||--o{ materials : uploads
  participants ||--o{ replacement_requests : "asked to replace"
  projects ||--o{ updates : posts
  updates ||--o{ update_deliveries : "sent as"
  participants ||--o{ update_deliveries : receives
  email_events ||--o{ update_deliveries : "delivered by"
```

## Rules enforced by the database

| Rule                           | How                                                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One active project per creator | Partial unique index `UQ_projects_one_active_per_creator` on `projects(creator_id)` where `status IN ('draft','casting_open','in_production') AND deleted_at IS NULL`                 |
| No overselling                 | `spots` has one row per seat, `UQ_spots_role_spot_number (role_id, spot_number)`, and `UQ_orders_one_live_per_spot` on `orders(spot_id)` where `payment_status IN ('pending','paid')` |
| Spot state is consistent       | `CHK_spots_state`: available has no order; reserved has an order and `reserved_until`; sold has an order                                                                              |
| Idempotent webhooks            | `stripe_events.id` (Stripe `evt_…`) is the primary key                                                                                                                                |
| Minimum price                  | `CHK_roles_price_min`: `price_cents >= 500`; `CHK_roles_total_spots_min`: `total_spots >= 1`                                                                                          |
| Sane amounts                   | `CHK_orders_amounts`: no negative money, commission and refunds never exceed gross                                                                                                    |
| Emails sent once               | `email_events.idempotency_key` is unique (for example `order:{id}:F01`)                                                                                                               |
| Unique, lowercase identities   | `users.email` unique and lowercase; `creators.slug` unique (when set and not deleted) and matches `^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$`                                                 |

## Tables

| Table                  | Purpose                                                      | Key columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                | Creator logins (fans never log in)                           | `email`, `password_hash` _private_, `email_verified_at`, `terms_version_accepted`, `guidelines_version_accepted`, `session_version`                                                                                                                                                                                                                                                                                                                                             |
| `creators`             | Public creator profile                                       | `user_id` _private_ (unique), `slug`, `display_name`, `avatar_key` _private_, `bio`, `links` jsonb, `stripe_account_id` _private_, `stripe_ready`                                                                                                                                                                                                                                                                                                                               |
| `projects`             | A casting call                                               | `creator_id`, `type`, `title`, `description`, `artwork_key` _private_, `preview_url`, `closes_at`, `release_estimate_original`, `release_estimate_current`, `status` (`draft`, `casting_open`, `in_production`, `released`, `cancelled`), `release_url`, `disclosures` jsonb, `published_at`, `closed_at`, `released_at`, `cancelled_at`                                                                                                                                        |
| `roles`                | A purchasable part                                           | `project_id`, `name`, `type_label`, `artwork_key` _private_, `description`, `promised_appearance`, `price_cents`, `currency`, `total_spots`, `photo_requirements` / `voice_requirements` / `extras` jsonb, `consent_version`, `locked`                                                                                                                                                                                                                                          |
| `spots`                | One seat of a role                                           | `role_id`, `spot_number`, `state` (`available`, `reserved`, `sold`), `reserved_until`, `order_id` (unique)                                                                                                                                                                                                                                                                                                                                                                      |
| `orders`               | A purchase of one spot                                       | `role_id`, `spot_id`, `is_gift`, `buyer_name`, `buyer_email` _private_, `role_snapshot` jsonb, `stripe_checkout_session_id` / `stripe_payment_intent_id` / `stripe_charge_id` _private_, `gross_cents`, `commission_cents`, `stripe_fee_cents`, `refunded_cents`, `net_cents`, `currency`, `payment_status` (`pending`, `paid`, `failed`, `expired`, `refunded`, `disputed`), `payout_status` (`pending`, `eligible`, `paid`, `held`), `reservation_expires_at`, `needs_refund` |
| `participants`         | Who appears in the video (exists as a draft before checkout) | `role_id`, `order_id` (unique, set at checkout), `name` / `email` _private_, `email_verified_at`, `materials_status` (`incomplete`, `submitted`, `replacement_requested`), `consent_id`                                                                                                                                                                                                                                                                                         |
| `gifts`                | Gift details of a gift order                                 | `order_id` (unique), `claim_token_hash` _private_, `claim_expires_at`, `recipient_email` / `recipient_name` / `message` _private_, `claim_status` (`unclaimed`, `claimed`, `expired`, `declined`, `revoked`), `buyer_token_hash` _private_                                                                                                                                                                                                                                      |
| `consents`             | Append-only consent records                                  | `participant_id`, `consent_version`, `scopes` jsonb (`likeness`, `voice`, `training`), `age_18_plus`, `accepted_refund_policy_version`, `ip_hash` _private_                                                                                                                                                                                                                                                                                                                     |
| `materials`            | Uploaded files in the private bucket                         | `participant_id`, `slot`, `object_key` _private_, `mime`, `size_bytes`, `version`, `access_state` (`pending_payment`, `available`, `superseded`, `deleted`), `replacement_state`, `deleted_at`                                                                                                                                                                                                                                                                                  |
| `replacement_requests` | Creator asks for new materials                               | `participant_id`, `material_ids` uuid[], `reason`, `status` (`open`, `fulfilled`, `cancelled`), `token_hash` _private_, `expires_at`                                                                                                                                                                                                                                                                                                                                            |
| `updates`              | Production updates                                           | `project_id`, `body`, `media_key` _private_, `audience` jsonb                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `update_deliveries`    | One update to one participant                                | `update_id`, `participant_id` (unique together), `email_event_id`, `status`                                                                                                                                                                                                                                                                                                                                                                                                     |
| `email_events`         | Every transactional email                                    | `idempotency_key` (unique), `template`, `recipient_hash`, `provider_message_id`, `status` (`queued`, `sent`, `failed`), `attempts`                                                                                                                                                                                                                                                                                                                                              |
| `stripe_events`        | Accepted Stripe webhook events                               | `id` (Stripe event ID, PK), `type`, `processed_at`, `payload` jsonb _private_                                                                                                                                                                                                                                                                                                                                                                                                   |
| `action_tokens`        | Single-use or expiring links                                 | `purpose` (`verify_email`, `reset_password`, `refresh_session`, `order_view`, `participant_draft`, `gift_claim`, `replacement`), `token_hash` _private_ (unique, SHA-256), `subject_id`, `expires_at`, `used_at`, `revoked_at`                                                                                                                                                                                                                                                  |
| `admin_audit_log`      | Admin actions                                                | `admin_user_id`, `action`, `target_type`, `target_id`, `details` jsonb, `created_at`                                                                                                                                                                                                                                                                                                                                                                                            |

Not yet modelled: payouts (waits on the P0 payments decisions, GR-18) and domain events (GR-5).

## Local data

`pnpm db:seed` adds a demo creator (`/demo-creator`) with a draft project and two roles. It is safe to
re-run.
