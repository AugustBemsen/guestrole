import { MigrationInterface, QueryRunner } from 'typeorm';

/** GR-23: last run of each scheduled job, for the stale-job alert. */
export class JobHeartbeats1796815110295 implements MigrationInterface {
  name = 'JobHeartbeats1796815110295';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "job_heartbeats" ("job" character varying(60) NOT NULL, "last_run_at" TIMESTAMP WITH TIME ZONE NOT NULL, "last_ok_at" TIMESTAMP WITH TIME ZONE, "last_error" text, CONSTRAINT "PK_03a9f7feb2af7b1419c22138854" PRIMARY KEY ("job"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "job_heartbeats"`);
  }
}
