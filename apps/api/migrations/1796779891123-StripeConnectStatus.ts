import { MigrationInterface, QueryRunner } from 'typeorm';

export class StripeConnectStatus1796779891123 implements MigrationInterface {
  name = 'StripeConnectStatus1796779891123';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "creators" ADD "stripe_requirements_due" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "creators" ADD "stripe_requirements_emailed_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_creators_stripe_account" ON "creators" ("stripe_account_id") WHERE "stripe_account_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_creators_stripe_account"`);
    await queryRunner.query(`ALTER TABLE "creators" DROP COLUMN "stripe_requirements_emailed_at"`);
    await queryRunner.query(`ALTER TABLE "creators" DROP COLUMN "stripe_requirements_due"`);
  }
}
