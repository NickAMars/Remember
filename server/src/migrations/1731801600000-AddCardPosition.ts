import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds a position column so users can reorder cards via drag-and-drop. */
export class AddCardPosition1731801600000 implements MigrationInterface {
  name = 'AddCardPosition1731801600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "sub_cards" ADD COLUMN IF NOT EXISTS "position" integer NOT NULL DEFAULT 0`);
    // Backfill: set position to match current creation-time order within each deck.
    await queryRunner.query(`
      UPDATE sub_cards SET position = ranked.rn - 1
      FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY master_card_id ORDER BY created_at ASC, id ASC) AS rn FROM sub_cards) ranked
      WHERE sub_cards.id = ranked.id
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_sub_cards_master_card_id_position" ON "sub_cards" ("master_card_id", "position")`);

    await queryRunner.query(`ALTER TABLE "pool_sub_cards" ADD COLUMN IF NOT EXISTS "position" integer NOT NULL DEFAULT 0`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_sub_cards_master_card_id_position"`);
    await queryRunner.query(`ALTER TABLE "sub_cards" DROP COLUMN IF EXISTS "position"`);
    await queryRunner.query(`ALTER TABLE "pool_sub_cards" DROP COLUMN IF EXISTS "position"`);
  }
}
