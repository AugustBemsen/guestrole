import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The whole schema in one migration. Nothing is deployed yet, so each ticket updates this file instead of adding a
 * migration (review rule, 10 Dec 2026). Generated from the entities with `pnpm db:migration:generate`, plus what
 * TypeORM cannot express: the gen_short_id() default and the UNLOGGED rate_limits table. After the first
 * production deploy, schema changes become new migrations after this one.
 */
export class Baseline1796777000000 implements MigrationInterface {
  name = 'Baseline1796777000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // projects.short_id default (GR-11): 8 random base62 characters. A function, so the column default has no
    // casts for TypeORM to diff.
    await queryRunner.query(`CREATE FUNCTION gen_short_id() RETURNS varchar LANGUAGE sql VOLATILE AS $$
            SELECT string_agg(substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', 1 + floor(random() * 62)::int, 1), '')
              FROM generate_series(1, 8)
        $$`);
    await queryRunner.query(
      `CREATE UNLOGGED TABLE "rate_limits" ("key" text NOT NULL, "hits" integer NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "blocked_until" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_8cb6aa4831e3e775ccf370521db" PRIMARY KEY ("key"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_rate_limits_expires_at" ON "rate_limits" ("expires_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "admin_audit_log" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "admin_user_id" uuid NOT NULL, "action" character varying(60) NOT NULL, "target_type" character varying(40) NOT NULL, "target_id" uuid NOT NULL, "reason" text, "details" jsonb NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_9425be48a9c753f5753017c61b2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_audit_log_admin" ON "admin_audit_log" ("admin_user_id", "created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_audit_log_target" ON "admin_audit_log" ("target_type", "target_id") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."action_token_purpose" AS ENUM('verify_email', 'reset_password', 'refresh_session', 'order_view', 'participant_draft', 'gift_claim', 'replacement', 'participant_access', 'update_media', 'change_email')`,
    );
    await queryRunner.query(
      `CREATE TABLE "action_tokens" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "purpose" "public"."action_token_purpose" NOT NULL, "token_hash" character varying(64) NOT NULL, "subject_id" uuid NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "used_at" TIMESTAMP WITH TIME ZONE, "revoked_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_d29a2a18dc1b6b8abe2a151bea0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_63c57b92920a1b20a070137d9f" ON "action_tokens" ("token_hash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_action_tokens_subject" ON "action_tokens" ("purpose", "subject_id") `,
    );
    await queryRunner.query(`CREATE TYPE "public"."user_role" AS ENUM('creator', 'admin')`);
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "email" character varying(320) NOT NULL, "password_hash" text NOT NULL, "email_verified_at" TIMESTAMP WITH TIME ZONE, "terms_version_accepted" character varying(20), "guidelines_version_accepted" character varying(20), "session_version" integer NOT NULL DEFAULT '0', "role" "public"."user_role" NOT NULL DEFAULT 'creator', "pending_email" character varying(320), "deletion_requested_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_users_email_lowercase" CHECK ("email" = lower("email")), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_97672ac88f789774dd47f7c8be" ON "users" ("email") `,
    );
    await queryRunner.query(
      `CREATE TABLE "creators" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deleted_at" TIMESTAMP WITH TIME ZONE, "user_id" uuid NOT NULL, "slug" character varying(40), "display_name" character varying(120) NOT NULL, "avatar_key" text, "bio" text, "links" jsonb NOT NULL DEFAULT '[]', "profile_completed_at" TIMESTAMP WITH TIME ZONE, "stripe_account_id" character varying(64), "stripe_ready" boolean NOT NULL DEFAULT false, "stripe_requirements_due" jsonb NOT NULL DEFAULT '[]', "stripe_requirements_emailed_at" TIMESTAMP WITH TIME ZONE, "restricted_at" TIMESTAMP WITH TIME ZONE, "payouts_paused_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "REL_864c435572b9eccb3e6d9e3fb0" UNIQUE ("user_id"), CONSTRAINT "CHK_creators_slug_format" CHECK ("slug" ~ '^[a-z][a-z0-9-]{1,28}[a-z0-9]$'), CONSTRAINT "PK_b27dd693f7df17bbfc21f00166a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5d0c29cb6412776aa03b3c4846" ON "creators" ("created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cd245499c28d4a0235ff5ec738" ON "creators" ("deleted_at") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_3c684201387598116a47fed23c" ON "creators" ("slug") WHERE "slug" IS NOT NULL AND "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_creators_stripe_account" ON "creators" ("stripe_account_id") WHERE "stripe_account_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "creator_slug_history" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "old_slug" character varying(40) NOT NULL, "creator_id" uuid NOT NULL, CONSTRAINT "PK_aff86ba0ce675d91b362012c46b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_8f0b8fbf7ed74792bd6374b281" ON "creator_slug_history" ("old_slug") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_af90ad4fde5ac85088947f9275" ON "creator_slug_history" ("creator_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "domain_events" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "type" character varying(80) NOT NULL, "aggregate_type" character varying(40) NOT NULL, "aggregate_id" uuid NOT NULL, "payload" jsonb NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "processed_at" TIMESTAMP WITH TIME ZONE, "attempts" integer NOT NULL DEFAULT '0', "last_error" text, CONSTRAINT "PK_66e0920a32dda3a89b46ee7a981" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_domain_events_aggregate" ON "domain_events" ("aggregate_type", "aggregate_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_domain_events_unprocessed" ON "domain_events" ("created_at") WHERE "processed_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."email_status" AS ENUM('queued', 'sent', 'failed', 'delivered', 'bounced', 'complained', 'suppressed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "email_events" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "idempotency_key" character varying(200) NOT NULL, "template" character varying(60) NOT NULL, "template_version" integer NOT NULL DEFAULT '1', "recipient_hash" character varying(64) NOT NULL, "provider_message_id" character varying(255), "status" "public"."email_status" NOT NULL DEFAULT 'queued', "attempts" integer NOT NULL DEFAULT '0', "last_error" text, CONSTRAINT "PK_2ab38c98c3ca9385eff428134c2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_1260671b391cc9ae9826e124fb" ON "email_events" ("idempotency_key") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_5849ab758066faf38326ae5f67" ON "email_events" ("provider_message_id") WHERE "provider_message_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_dd2135cb553e454156b26e68ca" ON "email_events" ("status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."project_status" AS ENUM('draft', 'casting_open', 'in_production', 'released', 'cancelled')`,
    );
    await queryRunner.query(
      `CREATE TABLE "projects" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deleted_at" TIMESTAMP WITH TIME ZONE, "creator_id" uuid NOT NULL, "short_id" character varying(12) NOT NULL DEFAULT gen_short_id(), "type" character varying(40), "title" character varying(140), "description" text, "artwork_key" text, "preview_url" text, "closes_at" TIMESTAMP WITH TIME ZONE, "release_estimate_original" date, "release_estimate_current" date, "status" "public"."project_status" NOT NULL DEFAULT 'draft', "release_url" text, "release_message" text, "disclosures" jsonb NOT NULL DEFAULT '{}', "published_at" TIMESTAMP WITH TIME ZONE, "closed_at" TIMESTAMP WITH TIME ZONE, "released_at" TIMESTAMP WITH TIME ZONE, "cancelled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_6271df0a7aed1d6c0691ce6ac50" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_301eb04c3ee67cb2ab9cb2ab7b" ON "projects" ("created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_11b52372ea51f9159efe2402d9" ON "projects" ("deleted_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4b86fad39217ca10aace123c7b" ON "projects" ("creator_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_projects_short_id" ON "projects" ("short_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a27865a7be17886e3088f4a650" ON "projects" ("status") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_projects_one_active_per_creator" ON "projects" ("creator_id") WHERE "status" IN ('draft', 'casting_open', 'in_production') AND "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "release_estimate_changes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "project_id" uuid NOT NULL, "from_month" date, "to_month" date NOT NULL, "note" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp(), CONSTRAINT "CHK_release_estimate_changes_moved" CHECK ("from_month" IS DISTINCT FROM "to_month"), CONSTRAINT "CHK_release_estimate_changes_note" CHECK (char_length("note") BETWEEN 1 AND 500), CONSTRAINT "PK_931e21fe95539db4bf9bf0bd655" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_release_estimate_changes_project" ON "release_estimate_changes" ("project_id", "created_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "roles" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deleted_at" TIMESTAMP WITH TIME ZONE, "project_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "type_label" character varying(60), "artwork_key" text, "description" text, "promised_appearance" text, "recipient_disclosure" text, "price_cents" integer NOT NULL, "currency" character(3) NOT NULL DEFAULT 'usd', "total_spots" integer NOT NULL, "photo_requirements" jsonb NOT NULL DEFAULT '{}', "voice_requirements" jsonb NOT NULL DEFAULT '{}', "extras" jsonb NOT NULL DEFAULT '[]', "consent_version" character varying(20), "locked" boolean NOT NULL DEFAULT false, CONSTRAINT "CHK_roles_total_spots_max" CHECK ("total_spots" <= 500), CONSTRAINT "CHK_roles_price_max" CHECK ("price_cents" <= 1000000), CONSTRAINT "CHK_roles_total_spots_min" CHECK ("total_spots" >= 1), CONSTRAINT "CHK_roles_price_min" CHECK ("price_cents" >= 500), CONSTRAINT "PK_c1433d71a4838793a49dcad46ab" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e5a52fc6f7a8dae64f645b0914" ON "roles" ("created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7fd0c79dc4e6083ddea850ac38" ON "roles" ("deleted_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cb48212dfe65dfe431d486034d" ON "roles" ("project_id") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."spot_state" AS ENUM('available', 'reserved', 'sold')`,
    );
    await queryRunner.query(
      `CREATE TABLE "spots" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "role_id" uuid NOT NULL, "spot_number" integer NOT NULL, "state" "public"."spot_state" NOT NULL DEFAULT 'available', "reserved_until" TIMESTAMP WITH TIME ZONE, "order_id" uuid, CONSTRAINT "UQ_spots_role_spot_number" UNIQUE ("role_id", "spot_number"), CONSTRAINT "REL_add30c3c4d775ad32586f26a10" UNIQUE ("order_id"), CONSTRAINT "CHK_spots_state" CHECK (("state" = 'available' AND "order_id" IS NULL) OR ("state" = 'reserved' AND "order_id" IS NOT NULL AND "reserved_until" IS NOT NULL) OR ("state" = 'sold' AND "order_id" IS NOT NULL)), CONSTRAINT "PK_cc8c0341ef60619746e42815cf4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_spots_role_state" ON "spots" ("role_id", "state") `);
    await queryRunner.query(
      `CREATE TYPE "public"."materials_status" AS ENUM('incomplete', 'submitted', 'replacement_requested')`,
    );
    await queryRunner.query(
      `CREATE TABLE "participants" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "role_id" uuid NOT NULL, "order_id" uuid, "name" character varying(120), "email" character varying(320), "email_verified_at" TIMESTAMP WITH TIME ZONE, "materials_status" "public"."materials_status" NOT NULL DEFAULT 'incomplete', "consent_id" uuid, CONSTRAINT "REL_a4de504482b1a22228f331fccf" UNIQUE ("order_id"), CONSTRAINT "PK_1cda06c31eec1c95b3365a0283f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_48d4a4e0ac8da6c61560c48ba9" ON "participants" ("role_id") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."payment_status" AS ENUM('pending', 'paid', 'failed', 'expired', 'refunded', 'disputed')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."payout_status" AS ENUM('pending', 'eligible', 'paid', 'held')`,
    );
    await queryRunner.query(
      `CREATE TABLE "orders" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "role_id" uuid NOT NULL, "spot_id" uuid NOT NULL, "participant_id" uuid, "is_gift" boolean NOT NULL DEFAULT false, "buyer_name" character varying(120) NOT NULL, "buyer_email" character varying(320) NOT NULL, "role_snapshot" jsonb NOT NULL, "stripe_checkout_session_id" character varying(255), "stripe_payment_intent_id" character varying(255), "stripe_charge_id" character varying(255), "gross_cents" integer NOT NULL, "commission_cents" integer NOT NULL, "stripe_fee_cents" integer, "refunded_cents" integer NOT NULL DEFAULT '0', "net_cents" integer, "currency" character(3) NOT NULL DEFAULT 'usd', "payment_status" "public"."payment_status" NOT NULL DEFAULT 'pending', "payout_status" "public"."payout_status" NOT NULL DEFAULT 'pending', "eligible_at" TIMESTAMP WITH TIME ZONE, "payout_notified_status" character varying(10), "reservation_expires_at" TIMESTAMP WITH TIME ZONE, "needs_refund" boolean NOT NULL DEFAULT false, CONSTRAINT "CHK_orders_amounts" CHECK ("gross_cents" >= 0 AND "commission_cents" >= 0 AND "commission_cents" <= "gross_cents" AND "refunded_cents" >= 0 AND "refunded_cents" <= "gross_cents" AND ("stripe_fee_cents" IS NULL OR "stripe_fee_cents" >= 0)), CONSTRAINT "PK_710e2d4957aa5878dfe94e4ac2f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_44bddc737da3eb04a238d58b7c" ON "orders" ("role_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_803ceb0ba7e6c88d1d97becf13" ON "orders" ("participant_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_f67a51f9bba36f3121dadbcd5c" ON "orders" ("stripe_checkout_session_id") WHERE "stripe_checkout_session_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_orders_payment_intent" ON "orders" ("stripe_payment_intent_id") WHERE "stripe_payment_intent_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_892cef7cd3962597f0a1c00679" ON "orders" ("payment_status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_orders_payout_due" ON "orders" ("eligible_at") WHERE "payout_status" = 'pending' AND "eligible_at" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_orders_one_live_per_spot" ON "orders" ("spot_id") WHERE "payment_status" IN ('pending', 'paid') AND "needs_refund" = false`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."gift_claim_status" AS ENUM('unclaimed', 'claimed', 'expired', 'declined', 'revoked')`,
    );
    await queryRunner.query(
      `CREATE TABLE "gifts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "order_id" uuid NOT NULL, "claim_token_hash" character varying(64), "claim_expires_at" TIMESTAMP WITH TIME ZONE, "recipient_email" character varying(320), "recipient_name" character varying(120), "message" text, "claim_status" "public"."gift_claim_status" NOT NULL DEFAULT 'unclaimed', "buyer_token_hash" character varying(64), "token_version" integer NOT NULL DEFAULT '0', "checkout_key" uuid, "acknowledged_at" TIMESTAMP WITH TIME ZONE, "claimed_at" TIMESTAMP WITH TIME ZONE, "last_resent_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "REL_bb2fe1e0d5e70c1ae1eb1879c0" UNIQUE ("order_id"), CONSTRAINT "PK_54242922934e1f322861d116af7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_30be6a5da6c8f27317916d2df6" ON "gifts" ("claim_token_hash") WHERE "claim_token_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_92b11c8dba7b8a70735edc36b7" ON "gifts" ("buyer_token_hash") WHERE "buyer_token_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_7f76a6923fa7c09c6e72cd3156" ON "gifts" ("checkout_key") WHERE "checkout_key" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "gift_claim_verifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "gift_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "email" character varying(320) NOT NULL, "code_hash" character varying(64) NOT NULL, "link_token_hash" character varying(64) NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_18c2dbd3db3632924f6c1ec5158" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_66c6b217fffaf70c40ea9d005a" ON "gift_claim_verifications" ("link_token_hash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4e396129b7b9c14ab2d4139ee1" ON "gift_claim_verifications" ("gift_id", "created_at") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."material_access_state" AS ENUM('pending_payment', 'available', 'superseded', 'revoked', 'deleted', 'pending_scan', 'infected')`,
    );
    await queryRunner.query(
      `CREATE TABLE "materials" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deleted_at" TIMESTAMP WITH TIME ZONE, "participant_id" uuid NOT NULL, "slot" character varying(40) NOT NULL, "object_key" text NOT NULL, "preview_key" text, "verified_at" TIMESTAMP WITH TIME ZONE, "mime" character varying(100) NOT NULL, "size_bytes" integer NOT NULL, "duration_ms" integer, "version" integer NOT NULL DEFAULT '1', "access_state" "public"."material_access_state" NOT NULL DEFAULT 'pending_payment', "replacement_state" character varying(40), "new_for_creator" boolean NOT NULL DEFAULT false, "scan_attempts" integer NOT NULL DEFAULT '0', "scan_next_at" TIMESTAMP WITH TIME ZONE, "scanned_at" TIMESTAMP WITH TIME ZONE, "scan_signature" character varying(120), "notify_on_clean" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_2fd1a93ecb222a28bef28663fa0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_441126f2e49a2ebf871331779f" ON "materials" ("created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3391cd8c2b84bdd5d9939a73aa" ON "materials" ("deleted_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_materials_participant_slot" ON "materials" ("participant_id", "slot") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_materials_scan_queue" ON "materials" ("scan_next_at") WHERE "access_state" = 'pending_scan' AND "deleted_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."export_status" AS ENUM('pending', 'building', 'ready', 'failed', 'expired')`,
    );
    await queryRunner.query(
      `CREATE TABLE "exports" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "project_id" uuid NOT NULL, "role_id" uuid, "requested_by" uuid NOT NULL, "status" "public"."export_status" NOT NULL DEFAULT 'pending', "object_key" text, "size_bytes" bigint, "file_count" integer, "attempts" integer NOT NULL DEFAULT '0', "started_at" TIMESTAMP WITH TIME ZONE, "ready_at" TIMESTAMP WITH TIME ZONE, "expires_at" TIMESTAMP WITH TIME ZONE, "last_error" character varying(500), CONSTRAINT "PK_bcf8528d214cbfc68c01f337511" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_1f4409c52647fba8e538d7554d" ON "exports" ("project_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d4d3441c8f65ee3c5626bc594b" ON "exports" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_exports_due" ON "exports" ("created_at") WHERE "status" IN ('pending', 'building')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."payout_record_status" AS ENUM('pending', 'paid', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "payouts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "creator_id" uuid NOT NULL, "stripe_transfer_id" character varying(255), "amount_cents" integer NOT NULL, "currency" character(3) NOT NULL, "order_ids" uuid array NOT NULL, "status" "public"."payout_record_status" NOT NULL DEFAULT 'pending', "created_by" uuid, "attempts" integer NOT NULL DEFAULT '0', "last_error" text, "leased_until" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_payouts_amount" CHECK ("amount_cents" > 0), CONSTRAINT "PK_76855dc4f0a6c18c72eea302e87" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e5417d679c3efc331193873c45" ON "payouts" ("creator_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_payouts_stripe_transfer" ON "payouts" ("stripe_transfer_id") WHERE "stripe_transfer_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."replacement_request_status" AS ENUM('open', 'fulfilled', 'cancelled', 'expired')`,
    );
    await queryRunner.query(
      `CREATE TABLE "replacement_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "participant_id" uuid NOT NULL, "material_ids" uuid array NOT NULL DEFAULT '{}', "slots" character varying(40) array NOT NULL DEFAULT '{}', "requested_by" uuid, "reason" text, "status" "public"."replacement_request_status" NOT NULL DEFAULT 'open', "token_hash" character varying(64), "expires_at" TIMESTAMP WITH TIME ZONE, "reminded_at" TIMESTAMP WITH TIME ZONE, "fulfilled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_5a0d173cb73f2cda890c59bd05c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d4a2cfd888db0c2ce63495ffa9" ON "replacement_requests" ("participant_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_replacement_requests_one_open" ON "replacement_requests" ("participant_id") WHERE "status" = 'open'`,
    );
    await queryRunner.query(
      `CREATE TABLE "consents" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "participant_id" uuid NOT NULL, "consent_version" character varying(20) NOT NULL, "scopes" jsonb NOT NULL, "age_18_plus" boolean NOT NULL, "accepted_refund_policy_version" character varying(20), "ip_hash" character varying(64), CONSTRAINT "PK_9efc68eb6aba7d638fb6ea034dd" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9ea2ae42111f8eec6541292e66" ON "consents" ("participant_id") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."refund_reason" AS ENUM('project_cancelled', 'late_payment', 'admin')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."refund_status" AS ENUM('pending', 'requested', 'succeeded', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "refunds" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "order_id" uuid NOT NULL, "amount_cents" integer NOT NULL, "currency" character(3) NOT NULL, "target_refunded_cents" integer NOT NULL, "reason" "public"."refund_reason" NOT NULL, "status" "public"."refund_status" NOT NULL DEFAULT 'pending', "stripe_refund_id" character varying(255), "attempts" integer NOT NULL DEFAULT '0', "next_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_error" character varying(500), "requested_at" TIMESTAMP WITH TIME ZONE, "succeeded_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_refunds_amount" CHECK ("amount_cents" > 0 AND "target_refunded_cents" >= "amount_cents"), CONSTRAINT "PK_5106efb01eeda7e49a78b869738" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_refunds_order" ON "refunds" ("order_id") `);
    await queryRunner.query(
      `CREATE INDEX "IDX_90c78d3c32a3346772edf34e73" ON "refunds" ("status") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_refunds_stripe_refund" ON "refunds" ("stripe_refund_id") WHERE "stripe_refund_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_refunds_due" ON "refunds" ("next_attempt_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE TABLE "stripe_events" ("id" character varying(255) NOT NULL, "type" character varying(100) NOT NULL, "processed_at" TIMESTAMP WITH TIME ZONE, "payload" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_d3247bd5fc3f66b6982bbcdd897" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "job_heartbeats" ("job" character varying(60) NOT NULL, "last_run_at" TIMESTAMP WITH TIME ZONE NOT NULL, "last_ok_at" TIMESTAMP WITH TIME ZONE, "last_error" text, CONSTRAINT "PK_03a9f7feb2af7b1419c22138854" PRIMARY KEY ("job"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."update_status" AS ENUM('awaiting_media', 'sending', 'sent')`,
    );
    await queryRunner.query(
      `CREATE TABLE "updates" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "project_id" uuid NOT NULL, "idempotency_key" uuid NOT NULL, "body" text NOT NULL, "media_key" text, "media_kind" character varying(10), "media_mime" character varying(60), "media_size_bytes" bigint, "audience" jsonb NOT NULL DEFAULT '{}', "mystery_confirmed" boolean NOT NULL DEFAULT false, "status" "public"."update_status" NOT NULL DEFAULT 'sending', "sent_at" TIMESTAMP WITH TIME ZONE, "recipient_count" integer NOT NULL DEFAULT '0', CONSTRAINT "CHK_updates_media" CHECK (("media_key" IS NULL) = ("media_kind" IS NULL)), CONSTRAINT "PK_6029912acac4189b62b8b57c880" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3b3f8709fd79cb8065572e9658" ON "updates" ("project_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_updates_project_idempotency" ON "updates" ("project_id", "idempotency_key") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."update_delivery_status" AS ENUM('pending', 'sent', 'failed', 'skipped')`,
    );
    await queryRunner.query(
      `CREATE TABLE "update_deliveries" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "update_id" uuid NOT NULL, "participant_id" uuid NOT NULL, "email_event_id" uuid, "status" "public"."update_delivery_status" NOT NULL DEFAULT 'pending', "attempts" integer NOT NULL DEFAULT '0', "next_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_error" character varying(500), "sent_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "UQ_update_deliveries_update_participant" UNIQUE ("update_id", "participant_id"), CONSTRAINT "PK_9a62d696e6013172b814a14eb73" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4ca7904e45bcd2e488cdbd1187" ON "update_deliveries" ("participant_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_update_deliveries_due" ON "update_deliveries" ("next_attempt_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `ALTER TABLE "creators" ADD CONSTRAINT "FK_864c435572b9eccb3e6d9e3fb0d" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "creator_slug_history" ADD CONSTRAINT "FK_af90ad4fde5ac85088947f92756" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" ADD CONSTRAINT "FK_4b86fad39217ca10aace123c7bd" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "roles" ADD CONSTRAINT "FK_cb48212dfe65dfe431d486034d2" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "spots" ADD CONSTRAINT "FK_f4972fc0f77681d1f6fd21d7c38" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "spots" ADD CONSTRAINT "FK_add30c3c4d775ad32586f26a10f" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "participants" ADD CONSTRAINT "FK_48d4a4e0ac8da6c61560c48ba9c" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "participants" ADD CONSTRAINT "FK_a4de504482b1a22228f331fccfa" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_44bddc737da3eb04a238d58b7cd" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_3068849aaa80f2706ef0f966116" FOREIGN KEY ("spot_id") REFERENCES "spots"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134" FOREIGN KEY ("participant_id") REFERENCES "participants"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "gifts" ADD CONSTRAINT "FK_bb2fe1e0d5e70c1ae1eb1879c01" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "gift_claim_verifications" ADD CONSTRAINT "FK_3e1cb71eb6d4e343604304e525c" FOREIGN KEY ("gift_id") REFERENCES "gifts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "materials" ADD CONSTRAINT "FK_e4d636c1acd266c06e4162edb86" FOREIGN KEY ("participant_id") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" ADD CONSTRAINT "FK_1f4409c52647fba8e538d7554d4" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" ADD CONSTRAINT "FK_fb5822a7e15d9602acfacc8a14c" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" ADD CONSTRAINT "FK_82fbfceb735f3dd721154759258" FOREIGN KEY ("requested_by") REFERENCES "creators"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payouts" ADD CONSTRAINT "FK_e5417d679c3efc331193873c458" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ADD CONSTRAINT "FK_d4a2cfd888db0c2ce63495ffa91" FOREIGN KEY ("participant_id") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "consents" ADD CONSTRAINT "FK_9ea2ae42111f8eec6541292e66c" FOREIGN KEY ("participant_id") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "refunds" ADD CONSTRAINT "FK_a42db6369017df60549539f5567" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "updates" ADD CONSTRAINT "FK_3b3f8709fd79cb8065572e9658d" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ADD CONSTRAINT "FK_58cee32efe8ee4bb5641b3efabc" FOREIGN KEY ("update_id") REFERENCES "updates"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ADD CONSTRAINT "FK_4ca7904e45bcd2e488cdbd11871" FOREIGN KEY ("participant_id") REFERENCES "participants"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ADD CONSTRAINT "FK_a6b8804e962366c8c2ff159feeb" FOREIGN KEY ("email_event_id") REFERENCES "email_events"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "release_estimate_changes" ADD CONSTRAINT "FK_14c41b7e690f252b84cfdb6e146" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "release_estimate_changes" DROP CONSTRAINT "FK_14c41b7e690f252b84cfdb6e146"`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" DROP CONSTRAINT "FK_a6b8804e962366c8c2ff159feeb"`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" DROP CONSTRAINT "FK_4ca7904e45bcd2e488cdbd11871"`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" DROP CONSTRAINT "FK_58cee32efe8ee4bb5641b3efabc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "updates" DROP CONSTRAINT "FK_3b3f8709fd79cb8065572e9658d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "refunds" DROP CONSTRAINT "FK_a42db6369017df60549539f5567"`,
    );
    await queryRunner.query(
      `ALTER TABLE "consents" DROP CONSTRAINT "FK_9ea2ae42111f8eec6541292e66c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" DROP CONSTRAINT "FK_d4a2cfd888db0c2ce63495ffa91"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payouts" DROP CONSTRAINT "FK_e5417d679c3efc331193873c458"`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" DROP CONSTRAINT "FK_82fbfceb735f3dd721154759258"`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" DROP CONSTRAINT "FK_fb5822a7e15d9602acfacc8a14c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" DROP CONSTRAINT "FK_1f4409c52647fba8e538d7554d4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "materials" DROP CONSTRAINT "FK_e4d636c1acd266c06e4162edb86"`,
    );
    await queryRunner.query(
      `ALTER TABLE "gift_claim_verifications" DROP CONSTRAINT "FK_3e1cb71eb6d4e343604304e525c"`,
    );
    await queryRunner.query(`ALTER TABLE "gifts" DROP CONSTRAINT "FK_bb2fe1e0d5e70c1ae1eb1879c01"`);
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_3068849aaa80f2706ef0f966116"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_44bddc737da3eb04a238d58b7cd"`,
    );
    await queryRunner.query(
      `ALTER TABLE "participants" DROP CONSTRAINT "FK_a4de504482b1a22228f331fccfa"`,
    );
    await queryRunner.query(
      `ALTER TABLE "participants" DROP CONSTRAINT "FK_48d4a4e0ac8da6c61560c48ba9c"`,
    );
    await queryRunner.query(`ALTER TABLE "spots" DROP CONSTRAINT "FK_add30c3c4d775ad32586f26a10f"`);
    await queryRunner.query(`ALTER TABLE "spots" DROP CONSTRAINT "FK_f4972fc0f77681d1f6fd21d7c38"`);
    await queryRunner.query(`ALTER TABLE "roles" DROP CONSTRAINT "FK_cb48212dfe65dfe431d486034d2"`);
    await queryRunner.query(
      `ALTER TABLE "projects" DROP CONSTRAINT "FK_4b86fad39217ca10aace123c7bd"`,
    );
    await queryRunner.query(
      `ALTER TABLE "creator_slug_history" DROP CONSTRAINT "FK_af90ad4fde5ac85088947f92756"`,
    );
    await queryRunner.query(
      `ALTER TABLE "creators" DROP CONSTRAINT "FK_864c435572b9eccb3e6d9e3fb0d"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_update_deliveries_due"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_4ca7904e45bcd2e488cdbd1187"`);
    await queryRunner.query(`DROP TABLE "update_deliveries"`);
    await queryRunner.query(`DROP TYPE "public"."update_delivery_status"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_updates_project_idempotency"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_3b3f8709fd79cb8065572e9658"`);
    await queryRunner.query(`DROP TABLE "updates"`);
    await queryRunner.query(`DROP TYPE "public"."update_status"`);
    await queryRunner.query(`DROP TABLE "job_heartbeats"`);
    await queryRunner.query(`DROP TABLE "stripe_events"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_refunds_due"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_refunds_stripe_refund"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_90c78d3c32a3346772edf34e73"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_refunds_order"`);
    await queryRunner.query(`DROP TABLE "refunds"`);
    await queryRunner.query(`DROP TYPE "public"."refund_status"`);
    await queryRunner.query(`DROP TYPE "public"."refund_reason"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_9ea2ae42111f8eec6541292e66"`);
    await queryRunner.query(`DROP TABLE "consents"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_replacement_requests_one_open"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_d4a2cfd888db0c2ce63495ffa9"`);
    await queryRunner.query(`DROP TABLE "replacement_requests"`);
    await queryRunner.query(`DROP TYPE "public"."replacement_request_status"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_payouts_stripe_transfer"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_e5417d679c3efc331193873c45"`);
    await queryRunner.query(`DROP TABLE "payouts"`);
    await queryRunner.query(`DROP TYPE "public"."payout_record_status"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_exports_due"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_d4d3441c8f65ee3c5626bc594b"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_1f4409c52647fba8e538d7554d"`);
    await queryRunner.query(`DROP TABLE "exports"`);
    await queryRunner.query(`DROP TYPE "public"."export_status"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_materials_scan_queue"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_materials_participant_slot"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_3391cd8c2b84bdd5d9939a73aa"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_441126f2e49a2ebf871331779f"`);
    await queryRunner.query(`DROP TABLE "materials"`);
    await queryRunner.query(`DROP TYPE "public"."material_access_state"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_4e396129b7b9c14ab2d4139ee1"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_66c6b217fffaf70c40ea9d005a"`);
    await queryRunner.query(`DROP TABLE "gift_claim_verifications"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_7f76a6923fa7c09c6e72cd3156"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_92b11c8dba7b8a70735edc36b7"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_30be6a5da6c8f27317916d2df6"`);
    await queryRunner.query(`DROP TABLE "gifts"`);
    await queryRunner.query(`DROP TYPE "public"."gift_claim_status"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_orders_one_live_per_spot"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_orders_payout_due"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_892cef7cd3962597f0a1c00679"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_orders_payment_intent"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_f67a51f9bba36f3121dadbcd5c"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_803ceb0ba7e6c88d1d97becf13"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_44bddc737da3eb04a238d58b7c"`);
    await queryRunner.query(`DROP TABLE "orders"`);
    await queryRunner.query(`DROP TYPE "public"."payout_status"`);
    await queryRunner.query(`DROP TYPE "public"."payment_status"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_48d4a4e0ac8da6c61560c48ba9"`);
    await queryRunner.query(`DROP TABLE "participants"`);
    await queryRunner.query(`DROP TYPE "public"."materials_status"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_spots_role_state"`);
    await queryRunner.query(`DROP TABLE "spots"`);
    await queryRunner.query(`DROP TYPE "public"."spot_state"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_cb48212dfe65dfe431d486034d"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_7fd0c79dc4e6083ddea850ac38"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_e5a52fc6f7a8dae64f645b0914"`);
    await queryRunner.query(`DROP TABLE "roles"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_release_estimate_changes_project"`);
    await queryRunner.query(`DROP TABLE "release_estimate_changes"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_projects_one_active_per_creator"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_a27865a7be17886e3088f4a650"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_projects_short_id"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_4b86fad39217ca10aace123c7b"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_11b52372ea51f9159efe2402d9"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_301eb04c3ee67cb2ab9cb2ab7b"`);
    await queryRunner.query(`DROP TABLE "projects"`);
    await queryRunner.query(`DROP TYPE "public"."project_status"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_dd2135cb553e454156b26e68ca"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_5849ab758066faf38326ae5f67"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_1260671b391cc9ae9826e124fb"`);
    await queryRunner.query(`DROP TABLE "email_events"`);
    await queryRunner.query(`DROP TYPE "public"."email_status"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_domain_events_unprocessed"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_domain_events_aggregate"`);
    await queryRunner.query(`DROP TABLE "domain_events"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_af90ad4fde5ac85088947f9275"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_8f0b8fbf7ed74792bd6374b281"`);
    await queryRunner.query(`DROP TABLE "creator_slug_history"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_creators_stripe_account"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_3c684201387598116a47fed23c"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_cd245499c28d4a0235ff5ec738"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_5d0c29cb6412776aa03b3c4846"`);
    await queryRunner.query(`DROP TABLE "creators"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_97672ac88f789774dd47f7c8be"`);
    await queryRunner.query(`DROP TABLE "users"`);
    await queryRunner.query(`DROP TYPE "public"."user_role"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_action_tokens_subject"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_63c57b92920a1b20a070137d9f"`);
    await queryRunner.query(`DROP TABLE "action_tokens"`);
    await queryRunner.query(`DROP TYPE "public"."action_token_purpose"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_admin_audit_log_target"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_admin_audit_log_admin"`);
    await queryRunner.query(`DROP TABLE "admin_audit_log"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_rate_limits_expires_at"`);
    await queryRunner.query(`DROP TABLE "rate_limits"`);
    await queryRunner.query(`DROP FUNCTION gen_short_id()`);
  }
}
