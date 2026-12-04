import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDemoData } from './install-demo-data.js';

let root: string;
let dataDir: string;
let demoDir: string;

async function put(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

const exists = (path: string) => readFile(path).then(() => true, () => false);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'demo-install-'));
  dataDir = join(root, 'data');
  demoDir = join(root, 'demo-data');
  await put(join(demoDir, 'primary-league-settings.json'), '{"demo":"settings"}');
  await put(join(demoDir, 'league-history/current-keepers.json'), '{"demo":"keepers"}');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('installDemoData', () => {
  it('refuses to put demo settings and keepers beside restored real draft history', async () => {
    await put(join(dataDir, 'league-history/leagueDraftHistory.json'), '{"real":"history"}');
    const { plan, copied } = await installDemoData({ dataDir, demoDir });
    expect(plan.kind).toBe('refuse');
    expect(copied).toEqual([]);
    expect(await exists(join(dataDir, 'primary-league-settings.json'))).toBe(false);
    expect(await exists(join(dataDir, 'league-history/current-keepers.json'))).toBe(false);
  });

  it('installs into an empty data/ and records what it installed', async () => {
    const { copied } = await installDemoData({ dataDir, demoDir });
    expect(copied).toEqual(['league-history/current-keepers.json', 'primary-league-settings.json']);
    const record = JSON.parse(await readFile(join(dataDir, '.demo-install.json'), 'utf8')) as { files: Record<string, string> };
    expect(Object.keys(record.files)).toEqual(['league-history/current-keepers.json', 'primary-league-settings.json']);
  });

  it('succeeds with nothing to install after demo-data/ changes under a complete demo worktree', async () => {
    await installDemoData({ dataDir, demoDir });
    await put(join(demoDir, 'primary-league-settings.json'), '{"demo":"settings v2"}');
    const { plan, copied } = await installDemoData({ dataDir, demoDir });
    expect(plan).toEqual({ kind: 'install', files: [] });
    expect(copied).toEqual([]);
  });

  it('recognises its own older installs when a new demo file is added', async () => {
    await installDemoData({ dataDir, demoDir });
    await put(join(demoDir, 'primary-league-settings.json'), '{"demo":"settings v2"}');
    await put(join(demoDir, 'predictions.json'), '{"demo":"predictions"}');
    const { copied } = await installDemoData({ dataDir, demoDir });
    expect(copied).toEqual(['predictions.json']);
  });

  it('still refuses an older real file when a new demo file is added', async () => {
    await put(join(dataDir, 'primary-league-settings.json'), '{"real":"settings"}');
    await put(join(dataDir, 'league-history/current-keepers.json'), '{"demo":"keepers"}');
    await put(join(demoDir, 'predictions.json'), '{"demo":"predictions"}');
    const { plan } = await installDemoData({ dataDir, demoDir });
    expect(plan.kind).toBe('refuse');
  });
});
