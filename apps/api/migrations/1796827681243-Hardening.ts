import { MigrationInterface, QueryRunner } from 'typeorm';

export class Hardening1796827681243 implements MigrationInterface {
  name = 'Hardening1796827681243';

  // Unlogged: counters are cheap to lose in a crash and written on every request (GR-34).
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNLOGGED TABLE "rate_limits" ("key" text NOT NULL, "hits" integer NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "blocked_until" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_8cb6aa4831e3e775ccf370521db" PRIMARY KEY ("key"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_rate_limits_expires_at" ON "rate_limits" ("expires_at") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_rate_limits_expires_at"`);
    await queryRunner.query(`DROP TABLE "rate_limits"`);
  }
}
