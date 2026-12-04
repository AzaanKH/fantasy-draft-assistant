/**
 * Copies demo-data/ into data/ for every file that is missing, so CI and fresh
 * clones can build and test without the untracked local data. Existing local
 * files are never overwritten, and a data/ tree holding real league data is
 * refused unless --allow-mixed is passed.
 */

import { constants, copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { catalogDataClassification } from '@fantasy-draft/shared/catalog';
import { Effect } from 'effect';
import { DATA_DIR, REPO_ROOT } from './model/duckdb.js';
import { io, runMain } from './effect-runtime.js';
import { planDemoInstall, type DemoFileComparison } from './demo-data-install-plan.js';

const DEMO_DATA_DIR = join(REPO_ROOT, 'demo-data');

async function compare(file: string): Promise<DemoFileComparison> {
  const existing = await readFile(join(DATA_DIR, file)).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (existing === null) return { file, state: 'missing' };
  const demo = await readFile(join(DEMO_DATA_DIR, file));
  const tracked = catalogDataClassification(`data/${file.split(sep).join('/')}`) === 'tracked';
  return { file, state: demo.equals(existing) ? 'identical' : 'different', tracked };
}

const program = Effect.gen(function* () {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const unknown = args.filter((arg) => arg !== '--allow-mixed');
  if (unknown.length > 0) return yield* Effect.fail(new Error(`Unknown argument ${unknown[0]}. Usage: pnpm data:demo:install [--allow-mixed]`));
  const entries = yield* io(() => readdir(DEMO_DATA_DIR, { recursive: true, withFileTypes: true }));
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => relative(DEMO_DATA_DIR, join(entry.parentPath, entry.name)));
  const comparisons = yield* io(() => Promise.all(files.map(compare)));
  const plan = planDemoInstall(comparisons, { allowMixed: args.includes('--allow-mixed') });
  if (plan.kind === 'refuse') {
    console.error(plan.message);
    process.exitCode = 1;
    return;
  }
  const installed = yield* Effect.forEach(plan.files, (file) => io(async () => {
    const target = join(DATA_DIR, file);
    await mkdir(dirname(target), { recursive: true });
    try {
      await copyFile(join(DEMO_DATA_DIR, file), target, constants.COPYFILE_EXCL);
      return [file];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return [];
      throw error;
    }
  }));
  const copied = installed.flat();
  console.log(copied.length > 0
    ? `Installed demo data into data/: ${copied.join(', ')}`
    : 'data/ already has every demo file; nothing was copied.');
});

runMain(program, 'Demo data install failed:');
