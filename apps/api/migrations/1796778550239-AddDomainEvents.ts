import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDomainEvents1796778550239 implements MigrationInterface {
  name = 'AddDomainEvents1796778550239';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "domain_events" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "type" character varying(80) NOT NULL, "aggregate_type" character varying(40) NOT NULL, "aggregate_id" uuid NOT NULL, "payload" jsonb NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "processed_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_66e0920a32dda3a89b46ee7a981" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_domain_events_aggregate" ON "domain_events" ("aggregate_type", "aggregate_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_domain_events_unprocessed" ON "domain_events" ("created_at") WHERE "processed_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_domain_events_unprocessed"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_domain_events_aggregate"`);
    await queryRunner.query(`DROP TABLE "domain_events"`);
  }
}
