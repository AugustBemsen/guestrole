import { MigrationInterface, QueryRunner } from 'typeorm';

export class GiftPurchase1796820468931 implements MigrationInterface {
  name = 'GiftPurchase1796820468931';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "gifts" ADD "token_version" integer NOT NULL DEFAULT '0'`);
    await queryRunner.query(`ALTER TABLE "gifts" ADD "checkout_key" uuid`);
    await queryRunner.query(`ALTER TABLE "gifts" ADD "acknowledged_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "gifts" ADD "last_resent_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_92b11c8dba7b8a70735edc36b7" ON "gifts" ("buyer_token_hash") WHERE "buyer_token_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_7f76a6923fa7c09c6e72cd3156" ON "gifts" ("checkout_key") WHERE "checkout_key" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_7f76a6923fa7c09c6e72cd3156"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_92b11c8dba7b8a70735edc36b7"`);
    await queryRunner.query(`ALTER TABLE "gifts" DROP COLUMN "last_resent_at"`);
    await queryRunner.query(`ALTER TABLE "gifts" DROP COLUMN "acknowledged_at"`);
    await queryRunner.query(`ALTER TABLE "gifts" DROP COLUMN "checkout_key"`);
    await queryRunner.query(`ALTER TABLE "gifts" DROP COLUMN "token_version"`);
  }
}
