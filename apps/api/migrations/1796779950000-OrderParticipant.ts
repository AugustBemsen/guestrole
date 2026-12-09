import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrderParticipant1796779950000 implements MigrationInterface {
  name = 'OrderParticipant1796779950000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "orders" ADD "participant_id" uuid`);
    await queryRunner.query(
      `CREATE INDEX "IDX_803ceb0ba7e6c88d1d97becf13" ON "orders" ("participant_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134" FOREIGN KEY ("participant_id") REFERENCES "participants"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_803ceb0ba7e6c88d1d97becf13"`);
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "participant_id"`);
  }
}
