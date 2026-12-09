import { MigrationInterface, QueryRunner } from 'typeorm';

export class EarningsSettings1796818698058 implements MigrationInterface {
  name = 'EarningsSettings1796818698058';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."payout_record_status" AS ENUM('pending', 'paid', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "payouts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "creator_id" uuid NOT NULL, "stripe_transfer_id" character varying(255), "amount_cents" integer NOT NULL, "currency" character(3) NOT NULL, "order_ids" uuid array NOT NULL, "status" "public"."payout_record_status" NOT NULL DEFAULT 'pending', "created_by" uuid NOT NULL, CONSTRAINT "CHK_payouts_amount" CHECK ("amount_cents" > 0), CONSTRAINT "PK_76855dc4f0a6c18c72eea302e87" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e5417d679c3efc331193873c45" ON "payouts" ("creator_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_payouts_stripe_transfer" ON "payouts" ("stripe_transfer_id") WHERE "stripe_transfer_id" IS NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "users" ADD "pending_email" character varying(320)`);
    await queryRunner.query(
      `ALTER TABLE "users" ADD "deletion_requested_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "payout_notified_status" character varying(10)`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_action_tokens_subject"`);
    await queryRunner.query(
      `ALTER TYPE "public"."action_token_purpose" RENAME TO "action_token_purpose_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."action_token_purpose" AS ENUM('verify_email', 'reset_password', 'refresh_session', 'order_view', 'participant_draft', 'gift_claim', 'replacement', 'participant_access', 'update_media', 'change_email')`,
    );
    await queryRunner.query(
      `ALTER TABLE "action_tokens" ALTER COLUMN "purpose" TYPE "public"."action_token_purpose" USING "purpose"::"text"::"public"."action_token_purpose"`,
    );
    await queryRunner.query(`DROP TYPE "public"."action_token_purpose_old"`);
    await queryRunner.query(
      `CREATE INDEX "IDX_action_tokens_subject" ON "action_tokens" ("purpose", "subject_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "payouts" ADD CONSTRAINT "FK_e5417d679c3efc331193873c458" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payouts" DROP CONSTRAINT "FK_e5417d679c3efc331193873c458"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_action_tokens_subject"`);
    // Change-email links can't exist under the old enum.
    await queryRunner.query(`DELETE FROM "action_tokens" WHERE "purpose" = 'change_email'`);
    await queryRunner.query(
      `CREATE TYPE "public"."action_token_purpose_old" AS ENUM('verify_email', 'reset_password', 'refresh_session', 'order_view', 'participant_draft', 'gift_claim', 'replacement', 'participant_access', 'update_media')`,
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
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "payout_notified_status"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "deletion_requested_at"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "pending_email"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_payouts_stripe_transfer"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_e5417d679c3efc331193873c45"`);
    await queryRunner.query(`DROP TABLE "payouts"`);
    await queryRunner.query(`DROP TYPE "public"."payout_record_status"`);
  }
}
