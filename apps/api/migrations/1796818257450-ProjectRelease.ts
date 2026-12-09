import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProjectRelease1796818257450 implements MigrationInterface {
  name = 'ProjectRelease1796818257450';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "projects" ADD "release_message" text`);
    await queryRunner.query(`ALTER TABLE "orders" ADD "eligible_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `CREATE INDEX "IDX_orders_payout_due" ON "orders" ("eligible_at") WHERE "payout_status" = 'pending' AND "eligible_at" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_orders_payout_due"`);
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "eligible_at"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "release_message"`);
  }
}
