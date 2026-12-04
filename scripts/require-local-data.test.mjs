import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { missingLocalData, missingLocalDataMessage, requireLocalData } from './require-local-data.mjs';

const temporaryRoots = [];
afterEach(async () => { await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function checkout({ demo, data }) {
  const root = await mkdtemp(path.join(tmpdir(), 'draft-local-data-'));
  temporaryRoots.push(root);
  for (const [dir, files] of [['demo-data', demo], ['data', data]]) {
    for (const file of files) {
      await mkdir(path.dirname(path.join(root, dir, file)), { recursive: true });
      await writeFile(path.join(root, dir, file), '{}');
    }
  }
  return root;
}

describe('local data preflight', () => {
  it('passes when every demo JSON file has a data/ counterpart', async () => {
    const root = await checkout({ demo: ['a.json', 'league-history/b.json', 'README.md'], data: ['a.json', 'league-history/b.json', 'extra.json'] });
    expect(await missingLocalData(root)).toEqual([]);
    expect(await requireLocalData(root)).toBe(0);
  });

  it('fails a fresh clone with the count, one example and both remedies', async () => {
    const root = await checkout({ demo: ['a.json', 'league-history/b.json', 'c.json'], data: ['c.json'] });
    expect(await missingLocalData(root)).toEqual(['a.json', 'league-history/b.json']);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await requireLocalData(root)).toBe(1);
    const message = error.mock.calls[0][0];
    expect(message).toContain('missing 2 files');
    expect(message).toContain('for example data/a.json');
    expect(message).toContain('Fresh clone or CI: run `pnpm data:demo:install`. Real-data checkout: restore the files from your backup.');
  });

  it('uses the singular for one missing file', () => {
    expect(missingLocalDataMessage(['x.json'])).toContain('missing 1 file that');
  });
});
