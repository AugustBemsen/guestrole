import { MigrationInterface, QueryRunner } from 'typeorm';

export class AdminTools1796822226761 implements MigrationInterface {
  name = 'AdminTools1796822226761';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "admin_audit_log" ADD "reason" text`);
    await queryRunner.query(`CREATE TYPE "public"."user_role" AS ENUM('creator', 'admin')`);
    await queryRunner.query(
      `ALTER TABLE "users" ADD "role" "public"."user_role" NOT NULL DEFAULT 'creator'`,
    );
    await queryRunner.query(`ALTER TABLE "creators" ADD "restricted_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TYPE "public"."refund_reason" RENAME TO "refund_reason_old"`);
    await queryRunner.query(
      `CREATE TYPE "public"."refund_reason" AS ENUM('project_cancelled', 'late_payment', 'admin')`,
    );
    await queryRunner.query(
      `ALTER TABLE "refunds" ALTER COLUMN "reason" TYPE "public"."refund_reason" USING "reason"::"text"::"public"."refund_reason"`,
    );
    await queryRunner.query(`DROP TYPE "public"."refund_reason_old"`);
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_audit_log_admin" ON "admin_audit_log" ("admin_user_id", "created_at") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Admin refunds can't be expressed in the old enum, and refunds are money records: refuse to drop them.
    await queryRunner.query(
      `DO $$ BEGIN IF EXISTS (SELECT 1 FROM "refunds" WHERE "reason" = 'admin') THEN RAISE EXCEPTION 'admin refunds exist; cannot revert AdminTools'; END IF; END $$`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_admin_audit_log_admin"`);
    await queryRunner.query(
      `CREATE TYPE "public"."refund_reason_old" AS ENUM('project_cancelled', 'late_payment')`,
    );
    await queryRunner.query(
      `ALTER TABLE "refunds" ALTER COLUMN "reason" TYPE "public"."refund_reason_old" USING "reason"::"text"::"public"."refund_reason_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."refund_reason"`);
    await queryRunner.query(`ALTER TYPE "public"."refund_reason_old" RENAME TO "refund_reason"`);
    await queryRunner.query(`ALTER TABLE "creators" DROP COLUMN "restricted_at"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "role"`);
    await queryRunner.query(`DROP TYPE "public"."user_role"`);
    await queryRunner.query(`ALTER TABLE "admin_audit_log" DROP COLUMN "reason"`);
  }
}
