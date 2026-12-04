import { describe, expect, it } from 'vitest';
import { decodeDemoProvenance, planDemoInstall } from './demo-data-install-plan.js';

describe('planDemoInstall', () => {
  it('installs every file into an empty data/ tree', () => {
    expect(planDemoInstall([
      { file: 'b.json', state: 'missing' },
      { file: 'a.json', state: 'missing' },
    ])).toEqual({ kind: 'install', files: ['a.json', 'b.json'] });
  });

  it('re-runs over demo data and fills only the gaps', () => {
    expect(planDemoInstall([
      { file: 'a.json', state: 'demo' },
      { file: 'b.json', state: 'missing' },
    ])).toEqual({ kind: 'install', files: ['b.json'] });
    expect(planDemoInstall([{ file: 'a.json', state: 'demo' }])).toEqual({ kind: 'install', files: [] });
  });

  it('succeeds with nothing to install when no file is missing, even beside real data', () => {
    expect(planDemoInstall([
      { file: 'a.json', state: 'real', reason: 'different' },
      { file: 'b.json', state: 'real', reason: 'unlisted' },
    ])).toEqual({ kind: 'install', files: [] });
  });

  it('refuses when a file with no demo counterpart is present', () => {
    const plan = planDemoInstall([
      { file: 'league-history/keeper-backup.json', state: 'real', reason: 'unlisted' },
      { file: 'primary-league-settings.json', state: 'missing' },
    ]);
    expect(plan.kind).toBe('refuse');
    if (plan.kind !== 'refuse') return;
    expect(plan.message).toContain('data/league-history/keeper-backup.json has no committed demo-data/ counterpart');
  });

  it('refuses a real-data checkout and names one real entry', () => {
    const plan = planDemoInstall([
      { file: 'z.json', state: 'real', reason: 'different' },
      { file: 'league/a.json', state: 'real', reason: 'symlink' },
      { file: 'missing.json', state: 'missing' },
    ]);
    expect(plan.kind).toBe('refuse');
    if (plan.kind !== 'refuse') return;
    expect(plan.example).toBe('league/a.json');
    expect(plan.message).toContain('data/league/a.json is a symbolic link (and 1 more)');
    expect(plan.message).toContain('Nothing was copied');
    expect(plan.message).toContain('Restore missing private files from your backup');
  });

  it('lets --allow-mixed fill gaps beside real data', () => {
    expect(planDemoInstall([
      { file: 'real.json', state: 'real', reason: 'different' },
      { file: 'gap.json', state: 'missing' },
    ], { allowMixed: true })).toEqual({ kind: 'install', files: ['gap.json'] });
  });
});

describe('decodeDemoProvenance', () => {
  it('reads an absent record as empty and rejects a malformed one', () => {
    expect(decodeDemoProvenance(null)).toEqual({ version: 1, files: {} });
    expect(decodeDemoProvenance('{"version":1,"files":{"a.json":"ab"}}').files).toEqual({ 'a.json': 'ab' });
    expect(() => decodeDemoProvenance('{"version":2,"files":{}}')).toThrow('not a version 1 demo install record');
  });
});
