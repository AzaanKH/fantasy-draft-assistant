import { execFileSync } from 'node:child_process';
import { link, lstat, mkdir, mkdtemp, open, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { digestFile, installDemoData } from './install-demo-data.js';

let root: string;
let dataDir: string;
let demoDir: string;

async function put(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const commit = (message: string) => {
  git('add', '-A', 'demo-data');
  git('-c', 'user.name=t', '-c', 'user.email=demo-test', '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
};
const exists = (path: string) => readFile(path).then(() => true, () => false);
const install = (allowMixed = false) => installDemoData({ repoRoot: root, dataDir, demoDir, allowMixed });
async function sparse(path: string, size: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const handle = await open(path, 'w');
  await handle.truncate(size);
  await handle.close();
}
/** A hasher that fails the test if it is asked to read anything under data/. */
const dataDigestSpy = () => vi.fn(async (path: string, format?: 'sha1' | 'sha256') => {
  if (path.startsWith(dataDir)) return { blob: 'read', sha256: 'read' };
  return digestFile(path, format);
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'demo-install-'));
  dataDir = join(root, 'data');
  demoDir = join(root, 'demo-data');
  git('init', '-q');
  await put(join(demoDir, 'primary-league-settings.json'), '{"demo":"settings"}');
  await put(join(demoDir, 'league-history/current-keepers.json'), '{"demo":"keepers"}');
  commit('demo v1');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('installDemoData', () => {
  it('installs into an empty data/ of a fresh clone and records what it installed', async () => {
    const { copied } = await install();
    expect(copied).toEqual(['league-history/current-keepers.json', 'primary-league-settings.json']);
    const record = JSON.parse(await readFile(join(dataDir, '.demo-install.json'), 'utf8')) as { files: Record<string, string> };
    expect(Object.keys(record.files)).toEqual(['league-history/current-keepers.json', 'primary-league-settings.json']);
  });

  it('refuses beside restored real draft history', async () => {
    await put(join(dataDir, 'league-history/leagueDraftHistory.json'), '{"real":"history"}');
    const { plan, copied } = await install();
    expect(plan.kind).toBe('refuse');
    expect(copied).toEqual([]);
    expect(await exists(join(dataDir, 'primary-league-settings.json'))).toBe(false);
  });

  it('refuses an unlisted extra file of any name or extension', async () => {
    await put(join(dataDir, 'league-history/keeper-backup.json'), '{"real":"backup"}');
    const { plan } = await install();
    expect(plan.kind === 'refuse' && plan.message).toContain('data/league-history/keeper-backup.json has no committed demo-data/ counterpart');
    await rm(join(dataDir, 'league-history'), { recursive: true });
    await put(join(dataDir, 'notes.txt'), 'real notes');
    expect((await install()).plan.kind).toBe('refuse');
  });

  it('refuses a symlink at a catalogued demo path even when it points at demo content', async () => {
    await mkdir(dataDir, { recursive: true });
    await symlink(join(demoDir, 'primary-league-settings.json'), join(dataDir, 'primary-league-settings.json'));
    const { plan, copied } = await install();
    expect(plan.kind === 'refuse' && plan.message).toContain('data/primary-league-settings.json is a symbolic link');
    expect(copied).toEqual([]);
  });

  it('ignores git-tracked data/ files, which every clone has', async () => {
    await put(join(dataDir, 'recommendation-policy.json'), '{"tracked":"policy"}');
    git('add', 'data/recommendation-policy.json');
    commit('tracked data');
    const { copied } = await install();
    expect(copied).toHaveLength(2);
  });

  it('recognises old demo copies through git history in a worktree installed before provenance existed', async () => {
    await put(join(dataDir, 'primary-league-settings.json'), '{"demo":"settings"}');
    await put(join(demoDir, 'primary-league-settings.json'), '{"demo":"settings v2"}');
    commit('demo v2');
    const { plan, copied, demo } = await install();
    expect(plan.kind).toBe('install');
    expect(demo).toEqual(['primary-league-settings.json']);
    expect(copied).toEqual(['league-history/current-keepers.json']);
  });

  it('succeeds with nothing to install and records provenance for byte-matching files', async () => {
    await put(join(dataDir, 'primary-league-settings.json'), '{"demo":"settings"}');
    await put(join(dataDir, 'league-history/current-keepers.json'), '{"demo":"keepers"}');
    const { plan, copied } = await install();
    expect(plan).toEqual({ kind: 'install', files: [] });
    expect(copied).toEqual([]);
    const record = JSON.parse(await readFile(join(dataDir, '.demo-install.json'), 'utf8')) as { files: Record<string, string> };
    expect(Object.keys(record.files)).toEqual(['league-history/current-keepers.json', 'primary-league-settings.json']);
  });

  it('recognises recorded installs of uncommitted demo content', async () => {
    await put(join(demoDir, 'primary-league-settings.json'), '{"demo":"uncommitted"}');
    await install();
    await put(join(demoDir, 'primary-league-settings.json'), '{"demo":"settings"}');
    await put(join(demoDir, 'predictions.json'), '{"demo":"predictions"}');
    const { copied } = await install();
    expect(copied).toEqual(['predictions.json']);
  });

  it('refuses a real file at a demo path and lets --allow-mixed override', async () => {
    await put(join(dataDir, 'primary-league-settings.json'), '{"real":"settings"}');
    const refused = await install();
    expect(refused.plan.kind === 'refuse' && refused.plan.message).toContain('matches no committed version');
    const mixed = await install(true);
    expect(mixed.copied).toEqual(['league-history/current-keepers.json']);
    expect(await readFile(join(dataDir, 'primary-league-settings.json'), 'utf8')).toBe('{"real":"settings"}');
  });

  it('classifies a file larger than 2 GiB with no demo counterpart without hashing it', async () => {
    await mkdir(join(dataDir, 'model'), { recursive: true });
    const handle = await open(join(dataDir, 'model/huge.duckdb'), 'w');
    await handle.truncate(2 ** 31 + 1);
    await handle.close();
    const digest = vi.fn(digestFile);
    const { plan } = await installDemoData({ repoRoot: root, dataDir, demoDir, digest });
    expect(plan.kind === 'refuse' && plan.example).toBe('model/huge.duckdb');
    expect(digest.mock.calls.map(([path]) => path).filter(path => path.startsWith(dataDir))).toEqual([]);
  });

  it('does not let uncommitted demo-data/ content vouch for identical data/ files', async () => {
    await put(join(demoDir, 'primary-league-settings.json'), '{"real":"settings"}');
    await put(join(dataDir, 'primary-league-settings.json'), '{"real":"settings"}');
    const modified = await install();
    expect(modified.plan.kind === 'refuse' && modified.plan.message).toContain('data/primary-league-settings.json matches no committed version');
    git('stash', '-q');
    git('stash', 'apply', '-q');
    expect((await install()).plan.kind).toBe('refuse');
    git('checkout', '-q', '--', 'demo-data');
    await rm(join(dataDir, 'primary-league-settings.json'));
    await put(join(demoDir, 'predictions.json'), '{"real":"predictions"}');
    await put(join(dataDir, 'predictions.json'), '{"real":"predictions"}');
    const untracked = await install();
    expect(untracked.plan.kind === 'refuse' && untracked.plan.message).toContain('data/predictions.json has no committed demo-data/ counterpart');
    expect(untracked.copied).toEqual([]);
  });

  it('refuses a symlinked install record and never reads or writes through it, even with --allow-mixed', async () => {
    const outside = join(root, 'outside.json');
    await put(outside, '{"version":1,"files":{}}');
    await mkdir(dataDir, { recursive: true });
    await symlink(outside, join(dataDir, '.demo-install.json'));
    const refused = await install();
    expect(refused.plan.kind === 'refuse' && refused.plan.message).toContain('data/.demo-install.json is a symbolic link');
    const mixed = await install(true);
    expect(mixed.copied).toEqual(['league-history/current-keepers.json', 'primary-league-settings.json']);
    expect(await readFile(outside, 'utf8')).toBe('{"version":1,"files":{}}');
    expect((await lstat(join(dataDir, '.demo-install.json'))).isSymbolicLink()).toBe(true);
  });

  it('replaces the install record atomically instead of writing into the existing file', async () => {
    const elsewhere = join(root, 'elsewhere.json');
    await put(elsewhere, '{"version":1,"files":{}}');
    await mkdir(dataDir, { recursive: true });
    await link(elsewhere, join(dataDir, '.demo-install.json'));
    expect((await install()).copied).toHaveLength(2);
    expect(await readFile(elsewhere, 'utf8')).toBe('{"version":1,"files":{}}');
    expect(Object.keys((JSON.parse(await readFile(join(dataDir, '.demo-install.json'), 'utf8')) as { files: object }).files)).toHaveLength(2);
    expect((await readdir(dataDir)).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it('classifies a sparse file over 2 GiB at a recorded demo path as real without hashing it', async () => {
    await install();
    await rm(join(dataDir, 'league-history/current-keepers.json'));
    await rm(join(dataDir, 'primary-league-settings.json'));
    await sparse(join(dataDir, 'primary-league-settings.json'), 2 ** 31 + 1);
    const digest = dataDigestSpy();
    const { plan } = await installDemoData({ repoRoot: root, dataDir, demoDir, digest });
    expect(plan.kind === 'refuse' && plan.example).toBe('primary-league-settings.json');
    expect(digest.mock.calls.map(([path]) => path).filter(path => path.startsWith(dataDir))).toEqual([]);
  });

  it('classifies a file at a committed-only demo path whose size matches no committed version without hashing it', async () => {
    await put(join(dataDir, 'primary-league-settings.json'), '{"demo":"settings", "padding": true}');
    await put(join(dataDir, 'league-history/current-keepers.json'), '{"demo":"keepers"}');
    await rm(join(demoDir, 'league-history/current-keepers.json'));
    const digest = dataDigestSpy();
    const { plan } = await installDemoData({ repoRoot: root, dataDir, demoDir, digest });
    expect(plan).toEqual({ kind: 'install', files: [] });
    expect(digest.mock.calls.map(([path]) => path)).toEqual([join(dataDir, 'league-history/current-keepers.json')]);
  });

  it('refuses an oversized install record without reading it', async () => {
    await sparse(join(dataDir, '.demo-install.json'), 2 ** 31 + 1);
    const { plan } = await install();
    expect(plan.kind === 'refuse' && plan.message).toContain('data/.demo-install.json is too large to be a demo install record');
  });

  it('reports a directory at a demo file path as an obstruction and never copies over it', async () => {
    await mkdir(join(dataDir, 'primary-league-settings.json'), { recursive: true });
    const refused = await install();
    expect(refused.plan.kind === 'refuse' && refused.plan.message).toContain('data/primary-league-settings.json is a directory where a demo file belongs');
    const mixed = await install(true);
    expect(mixed.copied).toEqual(['league-history/current-keepers.json']);
    expect(mixed.obstructed).toEqual(['primary-league-settings.json']);
    expect((await lstat(join(dataDir, 'primary-league-settings.json'))).isDirectory()).toBe(true);
  });

  it('reports a demo file whose parent directory is occupied by a file under --allow-mixed', async () => {
    await put(join(dataDir, 'league-history'), 'real notes');
    const mixed = await install(true);
    expect(mixed.copied).toEqual(['primary-league-settings.json']);
    expect(mixed.obstructed).toEqual(['league-history/current-keepers.json']);
    expect(await readFile(join(dataDir, 'league-history'), 'utf8')).toBe('real notes');
  });

  it('hashes by streaming with git hash-object semantics', async () => {
    const path = join(demoDir, 'primary-league-settings.json');
    expect((await digestFile(path)).blob).toBe(git('hash-object', path).trim());
  });
});
