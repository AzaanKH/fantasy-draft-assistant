import { describe, expect, it } from 'vitest';
import { gateChecks } from './checks.js';
import { scheduleChecks } from './scheduling.js';

describe('browser gate worker scheduling', () => {
  it('starts measured long checks first without changing the registry or scheduling serial builds', () => {
    const registered = gateChecks();
    const original = [...registered];
    const scheduled = scheduleChecks(registered);
    expect(scheduled[0]?.label).toBe('reduced motion stops all movement and keeps only short opacity fades');
    expect(scheduled.findIndex((check) => check.label.startsWith('hung queue save'))).toBeLessThan(3);
    expect(scheduled.every((check) => !check.serial)).toBe(true);
    expect(new Set(scheduled)).toEqual(new Set(registered.filter((check) => !check.serial)));
    expect(registered).toEqual(original);
  });

  it('keeps unprofiled checks in registration order and keeps a smoke selection intact', () => {
    const unknown = ['new check A', 'new check B'].map((label) => ({ label, serial: false }));
    expect(scheduleChecks(unknown)).toEqual(unknown);
    const smoke = gateChecks().filter((check) => check.tier === 'smoke');
    expect(new Set(scheduleChecks(smoke))).toEqual(new Set(smoke));
  });
});
