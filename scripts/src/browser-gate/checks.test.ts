import { describe, expect, it } from 'vitest';
import { checkRegistrar, gateChecks, type GateCheck } from './checks.js';

describe('browser gate check registration', () => {
  it('requires an explicit tier on every registration', () => {
    const checks: GateCheck[] = [];
    const add = checkRegistrar(checks);
    const run = async (): Promise<void> => {};
    // @ts-expect-error The tier is required so each check states whether it runs in smoke.
    add('no tier', run);
    add('smoke check', run, 'smoke');
    add('serial full check', run, 'full', true);
    expect(checks.slice(1)).toEqual([
      { label: 'smoke check', run, tier: 'smoke', serial: false },
      { label: 'serial full check', run, tier: 'full', serial: true },
    ]);
  });

  it('registers both tiers with unique labels', () => {
    const checks = gateChecks();
    expect(new Set(checks.map(check => check.tier))).toEqual(new Set(['smoke', 'full']));
    expect(new Set(checks.map(check => check.label)).size).toBe(checks.length);
  });
});
