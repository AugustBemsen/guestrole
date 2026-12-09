import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentIntentIndex1796780897574 implements MigrationInterface {
  name = 'PaymentIntentIndex1796780897574';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_orders_payment_intent" ON "orders" ("stripe_payment_intent_id") WHERE "stripe_payment_intent_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_orders_payment_intent"`);
  }
}
