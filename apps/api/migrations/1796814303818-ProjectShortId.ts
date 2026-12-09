import { MigrationInterface, QueryRunner } from 'typeorm';

/** GR-11: public project id for fan links (`/{slug}/{shortId}`); new rows get one from the entity. */
export class ProjectShortId1796814303818 implements MigrationInterface {
  name = 'ProjectShortId1796814303818';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 8 random base62 characters. A function, so the column default has no casts for TypeORM to diff.
    await queryRunner.query(`
            CREATE FUNCTION gen_short_id() RETURNS varchar LANGUAGE sql VOLATILE AS $$
                SELECT string_agg(substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', 1 + floor(random() * 62)::int, 1), '')
                  FROM generate_series(1, 8)
            $$`);
    // A volatile default is evaluated per row, so existing projects each get their own id.
    await queryRunner.query(
      `ALTER TABLE "projects" ADD "short_id" character varying(12) NOT NULL DEFAULT gen_short_id()`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_projects_short_id" ON "projects" ("short_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_projects_short_id"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "short_id"`);
    await queryRunner.query(`DROP FUNCTION gen_short_id()`);
  }
}
