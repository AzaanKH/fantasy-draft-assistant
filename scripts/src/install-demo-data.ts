/**
 * Copies demo-data/ into data/ for every file that is missing, so CI and fresh
 * clones can build and test without the untracked local data. Existing local
 * files are never overwritten, and a data/ tree holding real league data is
 * refused unless --allow-mixed is passed. Installed files are recorded in the
 * untracked data/.demo-install.json so later runs still recognise them as demo.
 */

import { createHash } from 'node:crypto';
import { constants, copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { catalogDataClassification } from '@fantasy-draft/shared/catalog';
import { Effect } from 'effect';
import { DATA_DIR, REPO_ROOT } from './model/duckdb.js';
import { io, isEntryPoint, runMain } from './effect-runtime.js';
import {
  decodeDemoProvenance, DEMO_PROVENANCE_FILE, planDemoInstall,
  type DemoFileComparison, type DemoInstallPlan,
} from './demo-data-install-plan.js';

const sha256 = (content: Buffer): string => createHash('sha256').update(content).digest('hex');

async function readOptional(path: string): Promise<Buffer | null> {
  return readFile(path).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
}

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  return entries.filter(entry => entry.isFile())
    .map(entry => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'));
}

export interface DemoInstallResult {
  readonly plan: DemoInstallPlan;
  readonly copied: readonly string[];
}

export async function installDemoData(options: {
  readonly dataDir: string;
  readonly demoDir: string;
  readonly allowMixed?: boolean;
}): Promise<DemoInstallResult> {
  const { dataDir, demoDir } = options;
  const provenancePath = join(dataDir, DEMO_PROVENANCE_FILE);
  const provenance = decodeDemoProvenance((await readOptional(provenancePath))?.toString('utf8') ?? null);
  const demoFiles = (await listFiles(demoDir)).filter(file => file.endsWith('.json'));
  const demoSet = new Set(demoFiles);
  const hashes = new Map<string, string>();

  const classify = (file: string) => catalogDataClassification(`data/${file}`);
  const compareDemo = async (file: string): Promise<DemoFileComparison> => {
    const existing = await readOptional(join(dataDir, file));
    if (existing === null) return { file, state: 'missing' };
    const demo = await readFile(join(demoDir, file));
    const tracked = classify(file) === 'tracked';
    if (demo.equals(existing)) {
      hashes.set(file, sha256(existing));
      return { file, state: 'identical', tracked };
    }
    return { file, state: provenance.files[file] === sha256(existing) ? 'installed' : 'different', tracked };
  };
  const comparePrivate = async (file: string): Promise<DemoFileComparison> => {
    const existing = await readFile(join(dataDir, file));
    return { file, state: provenance.files[file] === sha256(existing) ? 'installed' : 'unmatched' };
  };

  const privateOnly = (await listFiles(dataDir)).filter(file => !demoSet.has(file) && classify(file) === 'private');
  const comparisons = [
    ...await Promise.all(demoFiles.map(compareDemo)),
    ...await Promise.all(privateOnly.map(comparePrivate)),
  ];
  const plan = planDemoInstall(comparisons, { allowMixed: options.allowMixed });
  if (plan.kind === 'refuse' || plan.files.length === 0) return { plan, copied: [] };

  const copied: string[] = [];
  for (const file of plan.files) {
    const target = join(dataDir, file);
    await mkdir(dirname(target), { recursive: true });
    try {
      await copyFile(join(demoDir, file), target, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    hashes.set(file, sha256(await readFile(target)));
    copied.push(file);
  }
  const files = Object.fromEntries([...Object.entries(provenance.files), ...hashes].sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(provenancePath, `${JSON.stringify({ version: 1, files }, null, 2)}\n`);
  return { plan, copied };
}

const program = Effect.gen(function* () {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const unknown = args.filter((arg) => arg !== '--allow-mixed');
  if (unknown.length > 0) return yield* Effect.fail(new Error(`Unknown argument ${unknown[0]}. Usage: pnpm data:demo:install [--allow-mixed]`));
  const { plan, copied } = yield* io(() => installDemoData({
    dataDir: DATA_DIR,
    demoDir: join(REPO_ROOT, 'demo-data'),
    allowMixed: args.includes('--allow-mixed'),
  }));
  if (plan.kind === 'refuse') {
    console.error(plan.message);
    process.exitCode = 1;
    return;
  }
  console.log(copied.length > 0
    ? `Installed demo data into data/: ${copied.join(', ')}`
    : 'data/ already has every demo file; nothing to install.');
});

if (isEntryPoint(import.meta.url)) runMain(program, 'Demo data install failed:');
