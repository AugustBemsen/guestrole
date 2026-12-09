import type { MigrationInterface, QueryRunner } from 'typeorm';

/** GR-53: action token purpose for the fan casting page link (/cast/{token}). */
export class ParticipantAccessToken1796783000000 implements MigrationInterface {
  name = 'ParticipantAccessToken1796783000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."action_token_purpose" ADD VALUE IF NOT EXISTS 'participant_access'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Postgres can't drop an enum value; recreate the type without it.
    await queryRunner.query(`DELETE FROM "action_tokens" WHERE "purpose" = 'participant_access'`);
    await queryRunner.query(
      `ALTER TYPE "public"."action_token_purpose" RENAME TO "action_token_purpose_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."action_token_purpose" AS ENUM('verify_email', 'reset_password', 'refresh_session', 'order_view', 'participant_draft', 'gift_claim', 'replacement')`,
    );
    await queryRunner.query(
      `ALTER TABLE "action_tokens" ALTER COLUMN "purpose" TYPE "public"."action_token_purpose" USING "purpose"::text::"public"."action_token_purpose"`,
    );
    await queryRunner.query(`DROP TYPE "public"."action_token_purpose_old"`);
  }
}
