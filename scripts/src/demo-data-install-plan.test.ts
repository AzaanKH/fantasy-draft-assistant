import { describe, expect, it } from 'vitest';
import { planDemoInstall } from './demo-data-install-plan.js';

describe('planDemoInstall', () => {
  it('installs every file into an empty data/ tree', () => {
    expect(planDemoInstall([
      { file: 'b.json', state: 'missing' },
      { file: 'a.json', state: 'missing' },
    ])).toEqual({ kind: 'install', files: ['a.json', 'b.json'] });
  });

  it('re-runs over demo data and fills only the gaps', () => {
    expect(planDemoInstall([
      { file: 'a.json', state: 'identical' },
      { file: 'b.json', state: 'missing' },
    ])).toEqual({ kind: 'install', files: ['b.json'] });
    expect(planDemoInstall([{ file: 'a.json', state: 'identical' }])).toEqual({ kind: 'install', files: [] });
  });

  it('refuses a real-data checkout and names one differing file', () => {
    const plan = planDemoInstall([
      { file: 'z.json', state: 'different' },
      { file: 'league/a.json', state: 'different' },
      { file: 'missing.json', state: 'missing' },
    ]);
    expect(plan.kind).toBe('refuse');
    if (plan.kind !== 'refuse') return;
    expect(plan.example).toBe('league/a.json');
    expect(plan.message).toContain('data/league/a.json differs from demo-data/league/a.json (and 1 more)');
    expect(plan.message).toContain('Nothing was copied');
    expect(plan.message).toContain('Restore missing private files from your backup');
  });

  it('ignores tracked data files, which every clone has and which differ from demo', () => {
    expect(planDemoInstall([
      { file: 'recommendation-policy.json', state: 'different', tracked: true },
      { file: 'predictions.json', state: 'missing' },
    ])).toEqual({ kind: 'install', files: ['predictions.json'] });
  });

  it('lets --allow-mixed fill gaps beside real data', () => {
    expect(planDemoInstall([
      { file: 'real.json', state: 'different' },
      { file: 'gap.json', state: 'missing' },
    ], { allowMixed: true })).toEqual({ kind: 'install', files: ['gap.json'] });
  });
});
