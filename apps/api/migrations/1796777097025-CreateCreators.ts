import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCreators1796777097025 implements MigrationInterface {
  name = 'CreateCreators1796777097025';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "creators" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deleted_at" TIMESTAMP WITH TIME ZONE, "display_name" character varying(120) NOT NULL, "handle" character varying(40) NOT NULL, "bio" text, "is_active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_b27dd693f7df17bbfc21f00166a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5d0c29cb6412776aa03b3c4846" ON "creators" ("created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cd245499c28d4a0235ff5ec738" ON "creators" ("deleted_at") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_ad50330caa4013d9d962edf184" ON "creators" ("handle") WHERE "deleted_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_ad50330caa4013d9d962edf184"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_cd245499c28d4a0235ff5ec738"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_5d0c29cb6412776aa03b3c4846"`);
    await queryRunner.query(`DROP TABLE "creators"`);
  }
}
