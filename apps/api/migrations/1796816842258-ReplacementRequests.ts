import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReplacementRequests1796816842258 implements MigrationInterface {
  name = 'ReplacementRequests1796816842258';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ADD "slots" character varying(40) array NOT NULL DEFAULT '{}'`,
    );
    await queryRunner.query(`ALTER TABLE "replacement_requests" ADD "requested_by" uuid`);
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ADD "reminded_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ADD "fulfilled_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."replacement_request_status" RENAME TO "replacement_request_status_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."replacement_request_status" AS ENUM('open', 'fulfilled', 'cancelled', 'expired')`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ALTER COLUMN "status" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ALTER COLUMN "status" TYPE "public"."replacement_request_status" USING "status"::"text"::"public"."replacement_request_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ALTER COLUMN "status" SET DEFAULT 'open'`,
    );
    await queryRunner.query(`DROP TYPE "public"."replacement_request_status_old"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_replacement_requests_one_open" ON "replacement_requests" ("participant_id") WHERE "status" = 'open'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_replacement_requests_one_open"`);
    // Expired requests read as cancelled on the old schema.
    await queryRunner.query(
      `UPDATE "replacement_requests" SET "status" = 'cancelled' WHERE "status" = 'expired'`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."replacement_request_status_old" AS ENUM('open', 'fulfilled', 'cancelled')`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ALTER COLUMN "status" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ALTER COLUMN "status" TYPE "public"."replacement_request_status_old" USING "status"::"text"::"public"."replacement_request_status_old"`,
    );
    await queryRunner.query(
      `ALTER TABLE "replacement_requests" ALTER COLUMN "status" SET DEFAULT 'open'`,
    );
    await queryRunner.query(`DROP TYPE "public"."replacement_request_status"`);
    await queryRunner.query(
      `ALTER TYPE "public"."replacement_request_status_old" RENAME TO "replacement_request_status"`,
    );
    await queryRunner.query(`ALTER TABLE "replacement_requests" DROP COLUMN "fulfilled_at"`);
    await queryRunner.query(`ALTER TABLE "replacement_requests" DROP COLUMN "reminded_at"`);
    await queryRunner.query(`ALTER TABLE "replacement_requests" DROP COLUMN "requested_by"`);
    await queryRunner.query(`ALTER TABLE "replacement_requests" DROP COLUMN "slots"`);
  }
}
