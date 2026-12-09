import { MigrationInterface, QueryRunner } from 'typeorm';

export class EmailCatalogue1796819831108 implements MigrationInterface {
  name = 'EmailCatalogue1796819831108';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "domain_events" ADD "attempts" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(`ALTER TABLE "domain_events" ADD "last_error" text`);
    await queryRunner.query(`ALTER TYPE "public"."email_status" RENAME TO "email_status_old"`);
    await queryRunner.query(
      `CREATE TYPE "public"."email_status" AS ENUM('queued', 'sent', 'failed', 'delivered', 'bounced', 'complained', 'suppressed')`,
    );
    await queryRunner.query(`ALTER TABLE "email_events" ALTER COLUMN "status" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "email_events" ALTER COLUMN "status" TYPE "public"."email_status" USING "status"::"text"::"public"."email_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_events" ALTER COLUMN "status" SET DEFAULT 'queued'`,
    );
    await queryRunner.query(`DROP TYPE "public"."email_status_old"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Suppressed rows were never sent; the old enum has no place for them.
    await queryRunner.query(`DELETE FROM "email_events" WHERE "status" = 'suppressed'`);
    await queryRunner.query(
      `CREATE TYPE "public"."email_status_old" AS ENUM('queued', 'sent', 'failed', 'delivered', 'bounced', 'complained')`,
    );
    await queryRunner.query(`ALTER TABLE "email_events" ALTER COLUMN "status" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "email_events" ALTER COLUMN "status" TYPE "public"."email_status_old" USING "status"::"text"::"public"."email_status_old"`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_events" ALTER COLUMN "status" SET DEFAULT 'queued'`,
    );
    await queryRunner.query(`DROP TYPE "public"."email_status"`);
    await queryRunner.query(`ALTER TYPE "public"."email_status_old" RENAME TO "email_status"`);
    await queryRunner.query(`ALTER TABLE "domain_events" DROP COLUMN "last_error"`);
    await queryRunner.query(`ALTER TABLE "domain_events" DROP COLUMN "attempts"`);
  }
}
