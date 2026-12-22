import { DuckDBInstance } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';
import { seasonFeatureTableStatements } from './season-feature-tables.js';

const TABLE = 'model.dynastyprocess_player_ids';

/** Builds the identity table from [season, sleeper, gsis, fantasypros, name, position] source rows. */
async function identities(rows: readonly (readonly [number, string, string, string, string, string])[]) {
  const statement = seasonFeatureTableStatements(2026).find((sql) => sql.includes(`create or replace table ${TABLE} as`));
  if (!statement) throw new Error(`No statement builds ${TABLE}`);
  const connection = await (await DuckDBInstance.create(':memory:')).connect();
  try {
    await connection.run('create schema source; create schema model;');
    await connection.run(`create table source.dynastyprocess_player_ids as
      select *, 'NA' as espn_id, name as merge_name, 'FA' as team, 'NA' as age, 'NA' as draft_year, 'NA' as draft_round,
        'NA' as draft_pick
      from (values ${rows.map(([season, ...text]) => `(${String(season)}, ${text.map((value) => `'${value}'`).join(', ')})`).join(', ')})
        as t(db_season, sleeper_id, gsis_id, fantasypros_id, name, position)`);
    await connection.run(statement);
    return (await connection.runAndReadAll(
      `select player_name, sleeper_player_id, gsis_id, fantasypros_id, position from ${TABLE} order by player_name`
    )).getRowObjects();
  } finally {
    connection.closeSync();
  }
}

describe('DynastyProcess identity table', () => {
  it("keeps every player whose Sleeper ID is the source's 'NA', with missing IDs as null", async () => {
    expect(await identities([
      [2026, 'NA', 'g-1', 'fp-1', 'Gsis And Fp', 'WR'],
      [2026, 'NA', 'g-2', 'NA', 'Gsis Only', 'WR'],
      [2026, 'NA', 'NA', 'fp-3', 'Fp Only', 'WR'],
      [2026, 's-4', 'NA', 'NA', 'Sleeper Only', 'WR'],
    ])).toEqual([
      { player_name: 'Fp Only', sleeper_player_id: null, gsis_id: null, fantasypros_id: 'fp-3', position: 'WR' },
      { player_name: 'Gsis And Fp', sleeper_player_id: null, gsis_id: 'g-1', fantasypros_id: 'fp-1', position: 'WR' },
      { player_name: 'Gsis Only', sleeper_player_id: null, gsis_id: 'g-2', fantasypros_id: null, position: 'WR' },
      { player_name: 'Sleeper Only', sleeper_player_id: 's-4', gsis_id: null, fantasypros_id: null, position: 'WR' },
    ]);
  });

  it('keeps the newest row of one player, whichever ID identifies him', async () => {
    expect((await identities([
      [2025, 's-1', 'g-1', 'NA', 'Old Sleeper', 'RB'],
      [2026, 's-1', 'g-1', 'NA', 'New Sleeper', 'RB'],
      [2025, 'NA', 'g-2', 'NA', 'Old Gsis', 'RB'],
      [2026, 'NA', 'g-2', 'NA', 'New Gsis', 'RB'],
      [2025, 'NA', 'NA', 'fp-3', 'Old Fp', 'RB'],
      [2026, 'NA', 'NA', 'fp-3', 'New Fp', 'RB'],
    ])).map((row) => row['player_name'])).toEqual(['New Fp', 'New Gsis', 'New Sleeper']);
  });

  it('does not merge two players when one provider ID equals another provider ID', async () => {
    expect((await identities([
      [2026, '12133', 'NA', 'NA', 'By Sleeper', 'WR'],
      [2026, 'NA', 'NA', '12133', 'By Fp', 'WR'],
    ])).map((row) => row['player_name'])).toEqual(['By Fp', 'By Sleeper']);
  });

  it("stores the source's PK as K, as one player across both spellings", async () => {
    expect(await identities([
      [2025, 's-1', 'g-1', 'fp-1', 'Old Kicker', 'K'],
      [2026, 's-1', 'g-1', 'fp-1', 'New Kicker', 'PK'],
      [2026, 's-2', 'g-2', 'fp-2', 'Punter', 'PN'],
    ])).toEqual([
      { player_name: 'New Kicker', sleeper_player_id: 's-1', gsis_id: 'g-1', fantasypros_id: 'fp-1', position: 'K' },
    ]);
  });

  it('drops a row with no ID to join on', async () => {
    expect(await identities([[2026, 'NA', 'NA', 'NA', 'Nobody', 'TE']])).toEqual([]);
  });
});
