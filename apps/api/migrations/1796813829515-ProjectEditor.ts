import { MigrationInterface, QueryRunner } from 'typeorm';

/** GR-9: role price and spot limits (USD 10,000 and 500 spots), matching the API validation. */
export class ProjectEditor1796813829515 implements MigrationInterface {
  name = 'ProjectEditor1796813829515';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "roles" ADD CONSTRAINT "CHK_roles_total_spots_max" CHECK ("total_spots" <= 500)`,
    );
    await queryRunner.query(
      `ALTER TABLE "roles" ADD CONSTRAINT "CHK_roles_price_max" CHECK ("price_cents" <= 1000000)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "roles" DROP CONSTRAINT "CHK_roles_price_max"`);
    await queryRunner.query(`ALTER TABLE "roles" DROP CONSTRAINT "CHK_roles_total_spots_max"`);
  }
}
