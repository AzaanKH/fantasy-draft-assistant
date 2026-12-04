import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baselineGrowth, checkLintBaselineGrowth } from './check-lint-baseline-growth.mjs';

const a = 'a'.repeat(64);
const b = 'b'.repeat(64);
const entry = (rule, ...fingerprints) => ({ reason: 'Fixture.', occurrences: { [rule]: fingerprints } });

const temporaryRoots = [];
afterEach(async () => { await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function repository() {
  const root = await mkdtemp(path.join(tmpdir(), 'draft-baseline-growth-'));
  temporaryRoots.push(root);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Gate fixture', '-c', `user.email=${['fixture', 'example.invalid'].join('@')}`, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q');
  const commit = async (baseline, message) => {
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'eslint-baseline.json'), JSON.stringify(baseline));
    git('add', '.'); git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  return { root, git, commit };
}

describe('lint baseline growth', () => {
  it('finds occurrences added beyond the base multiset', () => {
    expect(baselineGrowth({ 'x.ts': entry('agent/no-json-cast', a) }, { 'x.ts': entry('agent/no-json-cast', a, a, b) }))
      .toEqual([{ file: 'x.ts', rule: 'agent/no-json-cast', fingerprint: a }, { file: 'x.ts', rule: 'agent/no-json-cast', fingerprint: b }]);
    expect(baselineGrowth({ 'x.ts': entry('agent/no-json-cast', a) }, { 'x.ts': entry('agent/no-pill-shape', a) })).toHaveLength(1);
  });

  it('allows removals and file renames', () => {
    expect(baselineGrowth({ 'x.ts': entry('agent/no-json-cast', a, b) }, { 'x.ts': entry('agent/no-json-cast', a) })).toEqual([]);
    expect(baselineGrowth({ 'old.ts': entry('agent/no-json-cast', a) }, { 'new.ts': entry('agent/no-json-cast', a) })).toEqual([]);
  });

  it('fails a PR that grows the baseline and passes one that shrinks it', async () => {
    const { root, git, commit } = await repository();
    const base = await commit({ 'x.ts': entry('agent/no-json-cast', a) }, 'base');
    const grown = await commit({ 'x.ts': entry('agent/no-json-cast', a, b) }, 'grow');
    await expect(checkLintBaselineGrowth(['--base', base, '--head', grown], { root })).rejects.toThrow('grew by 1 occurrence, for example agent/no-json-cast in x.ts');
    await expect(checkLintBaselineGrowth(['--base', base], { root })).rejects.toThrow('Fix the new violation');
    const shrunk = await commit({}, 'shrink');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await checkLintBaselineGrowth(['--base', grown, '--head', shrunk], { root })).toBe(0);
    expect(log.mock.calls[0][0]).toContain('did not grow');
    const event = path.join(root, '..', `${path.basename(root)}-event.json`);
    temporaryRoots.push(event);
    await writeFile(event, JSON.stringify({ pull_request: { base: { sha: base }, head: { sha: grown } } }));
    git('checkout', '-q', '--detach', grown);
    await expect(checkLintBaselineGrowth([], { root, env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event } })).rejects.toThrow('grew by 1');
  });

  it('fails a stale PR whose merge commit restores an allowance main already removed', async () => {
    const { root, git, commit } = await repository();
    await commit({ 'x.ts': entry('agent/no-json-cast', a, b) }, 'both allowances');
    git('branch', 'stale-pr');
    const main = await commit({ 'x.ts': entry('agent/no-json-cast', a) }, 'main removes b');
    git('checkout', '-q', 'stale-pr');
    await writeFile(path.join(root, 'other.ts'), 'export {};\n');
    git('add', '.'); git('commit', '-qm', 'unrelated PR work');
    const prHead = git('rev-parse', 'HEAD');
    // GitHub's merge ref: the PR merged into current main, here resolving to the PR's stale baseline.
    git('checkout', '-q', '--detach', main);
    git('merge', '-q', '--no-ff', '-s', 'ours', '--no-commit', prHead);
    git('checkout', prHead, '--', 'eslint-baseline.json', 'other.ts');
    git('commit', '-qm', 'merge PR');
    expect(git('show', 'HEAD:eslint-baseline.json')).toContain(b);
    // The merge-base view sees no growth, which is how the stale allowance slipped through.
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await checkLintBaselineGrowth(['--base', main, '--head', prHead], { root })).toBe(0);
    const event = path.join(root, '..', `${path.basename(root)}-stale-event.json`);
    temporaryRoots.push(event);
    await writeFile(event, JSON.stringify({ pull_request: { base: { sha: main }, head: { sha: prHead } } }));
    await expect(checkLintBaselineGrowth([], { root, env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event } }))
      .rejects.toThrow('grew by 1 occurrence, for example agent/no-json-cast in x.ts');
    log.mockRestore();
  });

  it('treats a base without a baseline file as empty', async () => {
    const { root, git, commit } = await repository();
    git('commit', '--allow-empty', '-qm', 'empty');
    const base = git('rev-parse', 'HEAD');
    const head = await commit({ 'x.ts': entry('agent/no-json-cast', a) }, 'add');
    await expect(checkLintBaselineGrowth(['--base', base, '--head', head], { root })).rejects.toThrow('grew by 1');
  });

  it('reports not checked without a base and rejects bad arguments', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await checkLintBaselineGrowth([], { env: {} })).toBe(0);
    expect(log.mock.calls[0][0]).toContain('not checked');
    await expect(checkLintBaselineGrowth(['--head', 'HEAD'], { env: {} })).rejects.toThrow('Supply --base');
    await expect(checkLintBaselineGrowth(['--base'], { env: {} })).rejects.toThrow('Usage');
    const { root } = await repository();
    await expect(checkLintBaselineGrowth(['--base', 'absent-commit'], { root })).rejects.toThrow('Fetch both commits');
  });
});
