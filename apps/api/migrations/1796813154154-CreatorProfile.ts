import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatorProfile1796813154154 implements MigrationInterface {
  name = 'CreatorProfile1796813154154';

  public async up(queryRunner: QueryRunner): Promise<void> {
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
      `ALTER TABLE "creators" ADD "profile_completed_at" TIMESTAMP WITH TIME ZONE`,
    );
    // GR-7 slug rules: 3 to 30 chars, starts with a letter. Pre-launch rows that break them lose
    // their slug (generated at sign-up; the creator picks one in C06, and publish requires one).
    await queryRunner.query(`ALTER TABLE "creators" DROP CONSTRAINT "CHK_creators_slug_format"`);
    await queryRunner.query(
      `UPDATE "creators" SET "slug" = NULL WHERE "slug" !~ '^[a-z][a-z0-9-]{1,28}[a-z0-9]$'`,
    );
    await queryRunner.query(
      `ALTER TABLE "creators" ADD CONSTRAINT "CHK_creators_slug_format" CHECK ("slug" ~ '^[a-z][a-z0-9-]{1,28}[a-z0-9]$')`,
    );
    await queryRunner.query(
      `ALTER TABLE "creator_slug_history" ADD CONSTRAINT "FK_af90ad4fde5ac85088947f92756" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "creator_slug_history" DROP CONSTRAINT "FK_af90ad4fde5ac85088947f92756"`,
    );
    await queryRunner.query(`ALTER TABLE "creators" DROP CONSTRAINT "CHK_creators_slug_format"`);
    await queryRunner.query(
      `ALTER TABLE "creators" ADD CONSTRAINT "CHK_creators_slug_format" CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$')`,
    );
    await queryRunner.query(`ALTER TABLE "creators" DROP COLUMN "profile_completed_at"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_af90ad4fde5ac85088947f9275"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_8f0b8fbf7ed74792bd6374b281"`);
    await queryRunner.query(`DROP TABLE "creator_slug_history"`);
  }
}
