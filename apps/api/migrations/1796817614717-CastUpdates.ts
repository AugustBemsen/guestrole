import { MigrationInterface, QueryRunner } from 'typeorm';

export class CastUpdates1796817614717 implements MigrationInterface {
  name = 'CastUpdates1796817614717';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "updates" ADD "idempotency_key" uuid NOT NULL DEFAULT gen_random_uuid()`,
    );
    // Existing rows get a random key; new rows always bring the client's.
    await queryRunner.query(`ALTER TABLE "updates" ALTER COLUMN "idempotency_key" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "updates" ADD "media_kind" character varying(10)`);
    await queryRunner.query(`ALTER TABLE "updates" ADD "media_mime" character varying(60)`);
    await queryRunner.query(`ALTER TABLE "updates" ADD "media_size_bytes" bigint`);
    await queryRunner.query(
      `ALTER TABLE "updates" ADD "mystery_confirmed" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."update_status" AS ENUM('awaiting_media', 'sending', 'sent')`,
    );
    await queryRunner.query(
      `ALTER TABLE "updates" ADD "status" "public"."update_status" NOT NULL DEFAULT 'sending'`,
    );
    await queryRunner.query(`ALTER TABLE "updates" ADD "sent_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `ALTER TABLE "updates" ADD "recipient_count" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ADD "attempts" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ADD "next_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ADD "last_error" character varying(500)`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ADD "sent_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_action_tokens_subject"`);
    await queryRunner.query(
      `ALTER TYPE "public"."action_token_purpose" RENAME TO "action_token_purpose_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."action_token_purpose" AS ENUM('verify_email', 'reset_password', 'refresh_session', 'order_view', 'participant_draft', 'gift_claim', 'replacement', 'participant_access', 'update_media')`,
    );
    await queryRunner.query(
      `ALTER TABLE "action_tokens" ALTER COLUMN "purpose" TYPE "public"."action_token_purpose" USING "purpose"::"text"::"public"."action_token_purpose"`,
    );
    await queryRunner.query(`DROP TYPE "public"."action_token_purpose_old"`);
    // Convert in place so existing rows keep their status.
    await queryRunner.query(
      `CREATE TYPE "public"."update_delivery_status" AS ENUM('pending', 'sent', 'failed', 'skipped')`,
    );
    await queryRunner.query(`ALTER TABLE "update_deliveries" ALTER COLUMN "status" DROP DEFAULT`);
    await queryRunner.query(
      `UPDATE "update_deliveries" SET "status" = 'pending' WHERE "status" NOT IN ('pending', 'sent', 'failed', 'skipped')`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ALTER COLUMN "status" TYPE "public"."update_delivery_status" USING "status"::"public"."update_delivery_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ALTER COLUMN "status" SET DEFAULT 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_action_tokens_subject" ON "action_tokens" ("purpose", "subject_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_updates_project_idempotency" ON "updates" ("project_id", "idempotency_key") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4ca7904e45bcd2e488cdbd1187" ON "update_deliveries" ("participant_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_update_deliveries_due" ON "update_deliveries" ("next_attempt_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `ALTER TABLE "updates" ADD CONSTRAINT "CHK_updates_media" CHECK (("media_key" IS NULL) = ("media_kind" IS NULL))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "updates" DROP CONSTRAINT "CHK_updates_media"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_update_deliveries_due"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_4ca7904e45bcd2e488cdbd1187"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_updates_project_idempotency"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_action_tokens_subject"`);
    await queryRunner.query(`ALTER TABLE "update_deliveries" ALTER COLUMN "status" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ALTER COLUMN "status" TYPE character varying(20) USING "status"::text`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_deliveries" ALTER COLUMN "status" SET DEFAULT 'pending'`,
    );
    await queryRunner.query(`DROP TYPE "public"."update_delivery_status"`);
    // Media links can't exist under the old enum.
    await queryRunner.query(`DELETE FROM "action_tokens" WHERE "purpose" = 'update_media'`);
    await queryRunner.query(
      `CREATE TYPE "public"."action_token_purpose_old" AS ENUM('participant_access', 'verify_email', 'reset_password', 'refresh_session', 'order_view', 'participant_draft', 'gift_claim', 'replacement')`,
    );
    await queryRunner.query(
      `ALTER TABLE "action_tokens" ALTER COLUMN "purpose" TYPE "public"."action_token_purpose_old" USING "purpose"::"text"::"public"."action_token_purpose_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."action_token_purpose"`);
    await queryRunner.query(
      `ALTER TYPE "public"."action_token_purpose_old" RENAME TO "action_token_purpose"`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_action_tokens_subject" ON "action_tokens" ("purpose", "subject_id") `,
    );
    await queryRunner.query(`ALTER TABLE "update_deliveries" DROP COLUMN "sent_at"`);
    await queryRunner.query(`ALTER TABLE "update_deliveries" DROP COLUMN "last_error"`);
    await queryRunner.query(`ALTER TABLE "update_deliveries" DROP COLUMN "next_attempt_at"`);
    await queryRunner.query(`ALTER TABLE "update_deliveries" DROP COLUMN "attempts"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "recipient_count"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "sent_at"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "status"`);
    await queryRunner.query(`DROP TYPE "public"."update_status"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "mystery_confirmed"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "media_size_bytes"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "media_mime"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "media_kind"`);
    await queryRunner.query(`ALTER TABLE "updates" DROP COLUMN "idempotency_key"`);
  }
}
