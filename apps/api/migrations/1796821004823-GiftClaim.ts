import { MigrationInterface, QueryRunner } from 'typeorm';

export class GiftClaim1796821004823 implements MigrationInterface {
  name = 'GiftClaim1796821004823';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "gift_claim_verifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "gift_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "email" character varying(320) NOT NULL, "code_hash" character varying(64) NOT NULL, "link_token_hash" character varying(64) NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_18c2dbd3db3632924f6c1ec5158" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_66c6b217fffaf70c40ea9d005a" ON "gift_claim_verifications" ("link_token_hash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4e396129b7b9c14ab2d4139ee1" ON "gift_claim_verifications" ("gift_id", "created_at") `,
    );
    await queryRunner.query(`ALTER TABLE "roles" ADD "recipient_disclosure" text`);
    await queryRunner.query(`ALTER TABLE "gifts" ADD "claimed_at" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `ALTER TABLE "gift_claim_verifications" ADD CONSTRAINT "FK_3e1cb71eb6d4e343604304e525c" FOREIGN KEY ("gift_id") REFERENCES "gifts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "gift_claim_verifications" DROP CONSTRAINT "FK_3e1cb71eb6d4e343604304e525c"`,
    );
    await queryRunner.query(`ALTER TABLE "gifts" DROP COLUMN "claimed_at"`);
    await queryRunner.query(`ALTER TABLE "roles" DROP COLUMN "recipient_disclosure"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_4e396129b7b9c14ab2d4139ee1"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_66c6b217fffaf70c40ea9d005a"`);
    await queryRunner.query(`DROP TABLE "gift_claim_verifications"`);
  }
}
