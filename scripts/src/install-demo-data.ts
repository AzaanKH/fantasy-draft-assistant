/**
 * Copies demo-data/ into data/ for every file that is missing, so CI and fresh
 * clones can build and test without the untracked local data. Existing local
 * files are never overwritten. Before copying, every untracked data/ entry is
 * classified: only regular files whose content matches a committed version of
 * demo-data/<same path>, or a hash recorded in data/.demo-install.json, count as
 * demo. Anything else marks a real-data checkout and is refused unless
 * --allow-mixed is passed.
 */

import { createHash } from 'node:crypto';
import { createReadStream, type Dirent } from 'node:fs';
import { constants, copyFile, lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Processes } from '@fantasy-draft/shared/node';
import { Effect } from 'effect';
import { DATA_DIR, REPO_ROOT } from './model/duckdb.js';
import { io, isEntryPoint, runMain } from './effect-runtime.js';
import {
  decodeDemoProvenance, DEMO_PROVENANCE_FILE, planDemoInstall,
  type DemoFileComparison, type DemoInstallPlan,
} from './demo-data-install-plan.js';

const toPosix = (path: string): string => path.split(sep).join('/');

async function git(repoRoot: string, args: readonly string[]): Promise<string> {
  const result = await Processes.run('git', args, { cwd: repoRoot, timeoutMs: 60_000, output: 'capture', maxOutputBytes: 256 * 1024 * 1024 });
  if (result.stdoutTruncated) throw new Error(`git ${args.join(' ')} printed more output than the demo installer reads.`);
  return result.stdout;
}

export interface FileDigest {
  /** Git blob id (`git hash-object` semantics) in the repository's object format. */
  readonly blob: string;
  readonly sha256: string;
}

/** Hashes a file by streaming it, so files larger than memory or the 2 GiB Buffer limit are fine. */
export async function digestFile(path: string, objectFormat: 'sha1' | 'sha256' = 'sha1'): Promise<FileDigest> {
  const { size } = await lstat(path);
  const blob = createHash(objectFormat).update(`blob ${String(size)}\0`);
  const sha256 = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    blob.update(chunk as Buffer);
    sha256.update(chunk as Buffer);
  }
  return { blob: blob.digest('hex'), sha256: sha256.digest('hex') };
}

async function readOptional(path: string): Promise<string | null> {
  return readFile(path, 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
}

async function listEntries(root: string): Promise<Dirent[]> {
  return readdir(root, { recursive: true, withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
}

const relativeTo = (root: string, entry: Dirent): string => toPosix(relative(root, join(entry.parentPath, entry.name)));

/** Every blob id demo-data/<path> has had in any commit reachable from any ref, keyed by demo-relative path. */
async function committedDemoBlobs(repoRoot: string, demoPrefix: string): Promise<Map<string, Set<string>>> {
  const log = await git(repoRoot, ['log', '--all', '--format=', '--raw', '--no-abbrev', '--no-renames', '-z', '--', demoPrefix]);
  const blobs = new Map<string, Set<string>>();
  const fields = log.split('\0');
  for (let index = 0; index + 1 < fields.length; index += 1) {
    const header = fields[index]?.trimStart() ?? '';
    if (!header.startsWith(':')) continue;
    const path = fields[++index] ?? '';
    const [, , oldBlob, newBlob] = header.split(' ');
    if (!path.startsWith(`${demoPrefix}/`)) continue;
    const file = path.slice(demoPrefix.length + 1);
    const known = blobs.get(file) ?? new Set<string>();
    for (const blob of [oldBlob, newBlob]) if (blob !== undefined && !/^0+$/.test(blob)) known.add(blob);
    blobs.set(file, known);
  }
  return blobs;
}

export interface DemoInstallResult {
  readonly plan: DemoInstallPlan;
  readonly copied: readonly string[];
  /** data/-relative paths classified as demo copies. */
  readonly demo: readonly string[];
}

export async function installDemoData(options: {
  /** Git work tree holding dataDir and demoDir; tracked files and demo history come from it. */
  readonly repoRoot: string;
  readonly dataDir: string;
  readonly demoDir: string;
  readonly allowMixed?: boolean;
  readonly digest?: typeof digestFile;
}): Promise<DemoInstallResult> {
  const { repoRoot, dataDir, demoDir } = options;
  const digest = options.digest ?? digestFile;
  const dataPrefix = toPosix(relative(repoRoot, dataDir));
  const demoPrefix = toPosix(relative(repoRoot, demoDir));
  const objectFormat = (await git(repoRoot, ['rev-parse', '--show-object-format']).catch(() => 'sha1')).trim() === 'sha256' ? 'sha256' : 'sha1';
  const tracked = new Set((await git(repoRoot, ['ls-files', '-z', '--cached', '--', dataPrefix])).split('\0')
    .filter(path => path.startsWith(`${dataPrefix}/`)).map(path => path.slice(dataPrefix.length + 1)));
  const history = await committedDemoBlobs(repoRoot, demoPrefix);

  const provenancePath = join(dataDir, DEMO_PROVENANCE_FILE);
  const provenance = decodeDemoProvenance(await readOptional(provenancePath));
  const demoFiles = (await listEntries(demoDir)).filter(entry => entry.isFile())
    .map(entry => relativeTo(demoDir, entry)).filter(file => file.endsWith('.json'));
  for (const file of demoFiles) {
    const { blob } = await digest(join(demoDir, file), objectFormat);
    history.set(file, (history.get(file) ?? new Set()).add(blob));
  }

  const recognised = new Map<string, string>();
  const classify = async (entry: Dirent): Promise<DemoFileComparison | null> => {
    const file = relativeTo(dataDir, entry);
    if (entry.isDirectory() || tracked.has(file) || file === DEMO_PROVENANCE_FILE) return null;
    if (entry.isSymbolicLink()) return { file, state: 'real', reason: 'symlink' };
    if (!entry.isFile()) return { file, state: 'real', reason: 'special' };
    const known = history.get(file);
    const recorded = provenance.files[file];
    if (known === undefined && recorded === undefined) return { file, state: 'real', reason: 'unlisted' };
    const { blob, sha256 } = await digest(join(dataDir, file), objectFormat);
    if (known?.has(blob) !== true && recorded !== sha256) return { file, state: 'real', reason: 'different' };
    recognised.set(file, sha256);
    return { file, state: 'demo' };
  };

  const present = await listEntries(dataDir);
  const presentFiles = new Set(present.map(entry => relativeTo(dataDir, entry)));
  const comparisons: DemoFileComparison[] = [
    ...(await Promise.all(present.map(classify))).filter(entry => entry !== null),
    ...demoFiles.filter(file => !presentFiles.has(file) && !tracked.has(file))
      .map(file => ({ file, state: 'missing' as const })),
  ];
  const demo = comparisons.filter(entry => entry.state === 'demo').map(entry => entry.file).sort();
  const plan = planDemoInstall(comparisons, { allowMixed: options.allowMixed });
  if (plan.kind === 'refuse') return { plan, copied: [], demo };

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
    recognised.set(file, (await digest(target, objectFormat)).sha256);
    copied.push(file);
  }
  if (recognised.size === 0) return { plan, copied, demo };
  const files = Object.fromEntries([...Object.entries(provenance.files), ...recognised].sort(([a], [b]) => a.localeCompare(b)));
  await mkdir(dataDir, { recursive: true });
  await writeFile(provenancePath, `${JSON.stringify({ version: 1, files }, null, 2)}\n`);
  return { plan, copied, demo };
}

const program = Effect.gen(function* () {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const unknown = args.filter((arg) => arg !== '--allow-mixed');
  if (unknown.length > 0) return yield* Effect.fail(new Error(`Unknown argument ${unknown[0]}. Usage: pnpm data:demo:install [--allow-mixed]`));
  const { plan, copied } = yield* io(() => installDemoData({
    repoRoot: REPO_ROOT,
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
