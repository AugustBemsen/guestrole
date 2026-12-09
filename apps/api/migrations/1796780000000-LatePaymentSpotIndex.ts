import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A late payment (GR-15) is recorded as paid with needs_refund and must not
 * count as the spot's live order, or it would collide with the fan who bought
 * the spot after the reservation was released. TypeORM does not diff index
 * WHERE clauses, so this one is hand-written; the entity declares the same.
 */
export class LatePaymentSpotIndex1796780000000 implements MigrationInterface {
  name = 'LatePaymentSpotIndex1796780000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_orders_one_live_per_spot"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_orders_one_live_per_spot" ON "orders" ("spot_id") WHERE "payment_status" IN ('pending', 'paid') AND "needs_refund" = false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_orders_one_live_per_spot"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_orders_one_live_per_spot" ON "orders" ("spot_id") WHERE "payment_status" IN ('pending', 'paid')`,
    );
  }
}
