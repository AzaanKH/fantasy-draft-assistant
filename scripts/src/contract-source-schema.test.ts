import { describe, expect, it } from 'vitest';
import { MAX_PLAYER_NAME_LENGTH } from '@fantasy-draft/shared/units';
import { decodeContractRows, decodeContractRelease, decodeContractBacktestRows, isContractSourceColumn } from './contract-source-schema.js';

describe('contract source schemas', () => {
  it.each([null, [], {}, { column_name: '' }, { column_name: 1 }])('preserves rejection of invalid source columns %j', value => {
    expect(isContractSourceColumn(value)).toBe(false);
  });
  it('rejects malformed contract query rows atomically', () => {
    expect(() => decodeContractRows([{ sleeper_player_id: '1', gsis_id: 'gsis', contract_end_year: 2026 }, { sleeper_player_id: '2', contract_end_year: 2026 }])).toThrow();
    expect(decodeContractRows([{ sleeper_player_id: 1n, gsis_id: 'gsis', contract_end_year: 2026n }])).toHaveLength(1);
  });
  it('rejects incomplete contract backtest query rows', () => {
    expect(() => decodeContractBacktestRows([{ season: 2026, gsis_id: 'gsis' }])).toThrow();
  });
  it('bounds live nflverse player names in contract backtest rows', () => {
    const [row] = decodeContractBacktestRows([{
      season: 2026, gsis_id: 'gsis', player_name: 'n'.repeat(307_200), position: 'WR', actual_points: null, age: null,
      experience: null, prior_points: null, prior_points_per_game_3yr: null, prior_games: null,
      prior_opportunity_per_game: null, prior_target_share: null, is_rookie: null, expected_role: 'high',
      contract_known: null, is_contract_year: null,
    }]);
    expect(row?.player_name).toHaveLength(MAX_PLAYER_NAME_LENGTH);
  });
  it('rejects malformed release timestamps before using contract freshness', () => {
    expect(() => decodeContractRelease({ assets: [{ name: 'historical_contracts.parquet', updated_at: 123 }] })).toThrow();
  });
});

