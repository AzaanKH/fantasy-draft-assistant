import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planStages, runStages, type Stage, type StageOutcome } from './verify-stages.js';

const stage = (name: string, extra: Partial<Stage> = {}): Stage => ({ name, command: ['true'], ...extra });
const outcome = (of: Stage, ok = true): StageOutcome => ({ stage: of, ok, ms: 0, output: '' });

describe('verify stages', () => {
  it('lints, type-checks and builds every workspace, and runs every root check once', () => {
    const names = planStages().map(({ name }) => name);
    const packages = readFileSync(new URL('../../pnpm-workspace.yaml', import.meta.url), 'utf8').match(/(?<=^\s+-\s+['"]?)[\w-]+/gm) ?? [];
    expect(packages.length).toBeGreaterThan(0);
    for (const gate of ['lint', 'typecheck', 'build']) {
      expect(names.filter(name => name.startsWith(`${gate} `)).sort()).toEqual(packages.map(directory => `${gate} ${directory}`).sort());
    }
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
    const commands = planStages().map(({ command }) => command.join(' '));
    // Each `pnpm x` or `node x` step chained in the separate root scripts must also be a stage here.
    const steps = ['typecheck', 'lint'].flatMap(name => (manifest.scripts[name] ?? '').split(' && ')).filter(step => !step.startsWith('pnpm run -r'));
    expect(steps.length).toBeGreaterThan(4);
    for (const step of [...steps, 'pnpm tokens:check', 'pnpm test', 'pnpm test:contracts']) expect(commands).toContain(step);
  });

  it('never exceeds its slots, and runs the lone stage after everything else', async () => {
    let running = 0;
    const seen: number[] = [];
    const order: string[] = [];
    await runStages([stage('a'), stage('last', { alone: true }), stage('b'), stage('c'), stage('d')], 2, async (current) => {
      seen.push(running += 1);
      await new Promise(resolve => setImmediate(resolve));
      running -= 1;
      order.push(current.name);
      return outcome(current);
    });
    expect(Math.max(...seen)).toBe(2);
    expect(order.at(-1)).toBe('last');
    expect([...order].sort()).toEqual(['a', 'b', 'c', 'd', 'last']);
  });

  it('keeps going past a failure but does not run what needed it', async () => {
    const ran: string[] = [];
    const outcomes = await runStages(
      [stage('build shared'), stage('build cli', { after: ['build shared'] }), stage('lint'), stage('tests', { alone: true })], 1,
      async (current) => { ran.push(current.name); return outcome(current, current.name !== 'build shared'); },
    );
    expect(ran).toEqual(['build shared', 'lint', 'tests']);
    expect(outcomes.filter(({ ok }) => !ok).map(({ stage: failed }) => failed.name)).toEqual(['build shared', 'build cli']);
  });
});
