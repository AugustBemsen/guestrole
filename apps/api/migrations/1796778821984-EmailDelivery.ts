import { MigrationInterface, QueryRunner } from 'typeorm';

export class EmailDelivery1796778821984 implements MigrationInterface {
  name = 'EmailDelivery1796778821984';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "email_events" ADD "template_version" integer NOT NULL DEFAULT '1'`,
    );
    await queryRunner.query(`ALTER TABLE "email_events" ADD "last_error" text`);
    await queryRunner.query(`ALTER TYPE "public"."email_status" RENAME TO "email_status_old"`);
    await queryRunner.query(
      `CREATE TYPE "public"."email_status" AS ENUM('queued', 'sent', 'failed', 'delivered', 'bounced', 'complained')`,
    );
    await queryRunner.query(`ALTER TABLE "email_events" ALTER COLUMN "status" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "email_events" ALTER COLUMN "status" TYPE "public"."email_status" USING "status"::"text"::"public"."email_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_events" ALTER COLUMN "status" SET DEFAULT 'queued'`,
    );
    await queryRunner.query(`DROP TYPE "public"."email_status_old"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_5849ab758066faf38326ae5f67" ON "email_events" ("provider_message_id") WHERE "provider_message_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_5849ab758066faf38326ae5f67"`);
    await queryRunner.query(
      `CREATE TYPE "public"."email_status_old" AS ENUM('queued', 'sent', 'failed')`,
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
    await queryRunner.query(`ALTER TABLE "email_events" DROP COLUMN "last_error"`);
    await queryRunner.query(`ALTER TABLE "email_events" DROP COLUMN "template_version"`);
  }
}
