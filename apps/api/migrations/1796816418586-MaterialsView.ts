import { MigrationInterface, QueryRunner } from 'typeorm';

export class MaterialsView1796816418586 implements MigrationInterface {
  name = 'MaterialsView1796816418586';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."export_status" AS ENUM('pending', 'building', 'ready', 'failed', 'expired')`,
    );
    await queryRunner.query(
      `CREATE TABLE "exports" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "project_id" uuid NOT NULL, "role_id" uuid, "requested_by" uuid NOT NULL, "status" "public"."export_status" NOT NULL DEFAULT 'pending', "object_key" text, "size_bytes" bigint, "file_count" integer, "attempts" integer NOT NULL DEFAULT '0', "started_at" TIMESTAMP WITH TIME ZONE, "ready_at" TIMESTAMP WITH TIME ZONE, "expires_at" TIMESTAMP WITH TIME ZONE, "last_error" character varying(500), CONSTRAINT "PK_bcf8528d214cbfc68c01f337511" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_1f4409c52647fba8e538d7554d" ON "exports" ("project_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d4d3441c8f65ee3c5626bc594b" ON "exports" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_exports_due" ON "exports" ("created_at") WHERE "status" IN ('pending', 'building')`,
    );
    await queryRunner.query(
      `ALTER TABLE "materials" ADD "new_for_creator" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" ADD CONSTRAINT "FK_1f4409c52647fba8e538d7554d4" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" ADD CONSTRAINT "FK_fb5822a7e15d9602acfacc8a14c" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" ADD CONSTRAINT "FK_82fbfceb735f3dd721154759258" FOREIGN KEY ("requested_by") REFERENCES "creators"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "exports" DROP CONSTRAINT "FK_82fbfceb735f3dd721154759258"`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" DROP CONSTRAINT "FK_fb5822a7e15d9602acfacc8a14c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "exports" DROP CONSTRAINT "FK_1f4409c52647fba8e538d7554d4"`,
    );
    await queryRunner.query(`ALTER TABLE "materials" DROP COLUMN "new_for_creator"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_exports_due"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_d4d3441c8f65ee3c5626bc594b"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_1f4409c52647fba8e538d7554d"`);
    await queryRunner.query(`DROP TABLE "exports"`);
    await queryRunner.query(`DROP TYPE "public"."export_status"`);
  }
}
