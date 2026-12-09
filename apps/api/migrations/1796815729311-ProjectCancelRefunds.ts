import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProjectCancelRefunds1796815729311 implements MigrationInterface {
  name = 'ProjectCancelRefunds1796815729311';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."refund_reason" AS ENUM('project_cancelled', 'late_payment')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."refund_status" AS ENUM('pending', 'requested', 'succeeded', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "refunds" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "order_id" uuid NOT NULL, "amount_cents" integer NOT NULL, "currency" character(3) NOT NULL, "target_refunded_cents" integer NOT NULL, "reason" "public"."refund_reason" NOT NULL, "status" "public"."refund_status" NOT NULL DEFAULT 'pending', "stripe_refund_id" character varying(255), "attempts" integer NOT NULL DEFAULT '0', "next_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_error" character varying(500), "requested_at" TIMESTAMP WITH TIME ZONE, "succeeded_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_refunds_amount" CHECK ("amount_cents" > 0 AND "target_refunded_cents" >= "amount_cents"), CONSTRAINT "PK_5106efb01eeda7e49a78b869738" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_refunds_order" ON "refunds" ("order_id") `);
    await queryRunner.query(
      `CREATE INDEX "IDX_90c78d3c32a3346772edf34e73" ON "refunds" ("status") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_refunds_stripe_refund" ON "refunds" ("stripe_refund_id") WHERE "stripe_refund_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_refunds_due" ON "refunds" ("next_attempt_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."material_access_state" RENAME TO "material_access_state_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."material_access_state" AS ENUM('pending_payment', 'available', 'superseded', 'revoked', 'deleted')`,
    );
    await queryRunner.query(`ALTER TABLE "materials" ALTER COLUMN "access_state" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "materials" ALTER COLUMN "access_state" TYPE "public"."material_access_state" USING "access_state"::"text"::"public"."material_access_state"`,
    );
    await queryRunner.query(
      `ALTER TABLE "materials" ALTER COLUMN "access_state" SET DEFAULT 'pending_payment'`,
    );
    await queryRunner.query(`DROP TYPE "public"."material_access_state_old"`);
    await queryRunner.query(
      `ALTER TABLE "refunds" ADD CONSTRAINT "FK_a42db6369017df60549539f5567" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "refunds" DROP CONSTRAINT "FK_a42db6369017df60549539f5567"`,
    );
    // Revoked materials stay hidden from the creator on the old schema.
    await queryRunner.query(
      `UPDATE "materials" SET "access_state" = 'superseded' WHERE "access_state" = 'revoked'`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."material_access_state_old" AS ENUM('pending_payment', 'available', 'superseded', 'deleted')`,
    );
    await queryRunner.query(`ALTER TABLE "materials" ALTER COLUMN "access_state" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "materials" ALTER COLUMN "access_state" TYPE "public"."material_access_state_old" USING "access_state"::"text"::"public"."material_access_state_old"`,
    );
    await queryRunner.query(
      `ALTER TABLE "materials" ALTER COLUMN "access_state" SET DEFAULT 'pending_payment'`,
    );
    await queryRunner.query(`DROP TYPE "public"."material_access_state"`);
    await queryRunner.query(
      `ALTER TYPE "public"."material_access_state_old" RENAME TO "material_access_state"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_refunds_due"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_refunds_stripe_refund"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_90c78d3c32a3346772edf34e73"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_refunds_order"`);
    await queryRunner.query(`DROP TABLE "refunds"`);
    await queryRunner.query(`DROP TYPE "public"."refund_status"`);
    await queryRunner.query(`DROP TYPE "public"."refund_reason"`);
  }
}
