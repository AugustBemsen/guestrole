import { MigrationInterface, QueryRunner } from 'typeorm';

export class MaterialVerification1796779093479 implements MigrationInterface {
  name = 'MaterialVerification1796779093479';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "materials" ADD "preview_key" text`);
    await queryRunner.query(`ALTER TABLE "materials" ADD "verified_at" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "materials" DROP COLUMN "verified_at"`);
    await queryRunner.query(`ALTER TABLE "materials" DROP COLUMN "preview_key"`);
  }
}
