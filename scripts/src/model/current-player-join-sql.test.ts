import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';
import { clampName, MAX_PLAYER_NAME_LENGTH } from '@fantasy-draft/shared/units';
import { currentPlayerJoinSql, normalizeNameSql } from './current-player-join-sql.js';

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** Builds every input table from (id, name) rows the way init-duckdb does, then runs the join. */
async function join(
  connection: DuckDBConnection,
  rows: {
    readonly sleeper: readonly (readonly [id: string, name: string])[];
    readonly rankings?: readonly (readonly [rank: number, name: string])[];
    readonly contracts?: readonly (readonly [id: string, name: string])[];
  }
): Promise<Record<string, unknown>[]> {
  const values = (list: readonly (readonly [string | number, string])[], first: string) => list.length
    ? `select ${first}, ${normalizeNameSql('name')} as normalized_name, 'WR' as position, 'KC' as team, * exclude (key, name), name as player_name
        from (values ${list.map(([key, name]) => `(${typeof key === 'number' ? String(key) : quote(key)}, ${quote(name)})`).join(', ')}) as t(key, name)`
    : `select ${first.replace(/key/, 'null')}, null::varchar as normalized_name, 'WR' as position, 'KC' as team, null::varchar as player_name where false`;
  await connection.run(`create table sleeper as select *, null::double as sleeper_adp, 5.0 as age, 5.0 as years_experience, null::varchar as status
    from (${values(rows.sleeper, 'key::varchar as sleeper_player_id')})`);
  await connection.run(`create table rankings as select *, ecr_rank as positional_rank, ecr_rank as best_rank, ecr_rank as worst_rank, ecr_rank::double as avg_rank
    from (${values(rows.rankings ?? [], 'key::integer as ecr_rank')})`);
  await connection.run(`create table adp as select *, null::double as consensus_adp from rankings where false`);
  await connection.run(`create table projections as select *, null::double as projected_points, null::double as floor_points, null::double as ceiling_points from rankings where false`);
  await connection.run(`create table news as select *, null::varchar as news_status, null::varchar as headline, null::timestamp as updated_at from rankings where false`);
  await connection.run(`create table contracts as select *, 2026 as contract_end_year, true as is_contract_year
    from (${values(rows.contracts ?? [], 'key::varchar as sleeper_player_id')})`);
  await connection.run(`create table team_env as select 'KC' as team, 1.0 as offense_score, 'high' as pass_volume, 'high' as rush_volume,
    1 as points_rank, 1 as pass_attempts_rank, 1 as rush_attempts_rank, true as coaching_stability`);
  const reader = await connection.runAndReadAll(`select sleeper_player_id, ecr_rank, is_contract_year from (${currentPlayerJoinSql({
    sleeper: 'sleeper', rankings: 'rankings', adp: 'adp', projections: 'projections', news: 'news', contracts: 'contracts', teamEnvironment: 'team_env',
  })}) order by sleeper_player_id`);
  return reader.getRowObjects();
}

async function withConnection<A>(use: (connection: DuckDBConnection) => Promise<A>): Promise<A> {
  const connection = await (await DuckDBInstance.create(':memory:')).connect();
  try {
    return await use(connection);
  } finally {
    connection.closeSync();
  }
}

describe('current-player join', () => {
  // Player a's 79-character name fits the bound; b's longer one clamps to a's text plus an ellipsis.
  const nameA = 'x'.repeat(79);
  const clampedB = clampName(`${nameA} Bob`, MAX_PLAYER_NAME_LENGTH);

  it('marks the contract year on the player whose ID the contract carries, not on a name look-alike', async () => {
    const rows = await withConnection((connection) => join(connection, {
      sleeper: [['a', nameA], ['b', clampedB]],
      contracts: [['b', clampedB]],
    }));
    expect(rows).toEqual([
      { sleeper_player_id: 'a', ecr_rank: null, is_contract_year: false },
      { sleeper_player_id: 'b', ecr_rank: null, is_contract_year: true },
    ]);
  });

  it('never joins a clamped name, even where its normalization equals a whole name', async () => {
    const rows = await withConnection((connection) => join(connection, {
      sleeper: [['a', nameA], ['b', clampedB]],
      rankings: [[7, clampedB]],
    }));
    expect(rows.map((row) => row['ecr_rank'])).toEqual([null, null]);
  });

  it('resolves a name key two players share to neither, on either side', async () => {
    const rows = await withConnection((connection) => join(connection, {
      sleeper: [['a', 'Mike Williams'], ['b', 'Mike Williams'], ['c', 'Solo Name'], ['d', 'Twin Ranks']],
      rankings: [[1, 'Mike Williams'], [2, 'Solo Name'], [3, 'Twin Ranks'], [4, 'Twin Ranks']],
    }));
    expect(rows.map((row) => row['ecr_rank'])).toEqual([null, null, 2, null]);
  });
});
