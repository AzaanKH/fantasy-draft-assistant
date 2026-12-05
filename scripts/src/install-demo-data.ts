/**
 * Copies demo-data/ into data/ for every file that is missing, so CI and fresh
 * clones can build and test without the untracked local data. Existing local
 * entries are never overwritten. Before copying, every untracked data/ entry is
 * classified: only regular files whose content matches a version of
 * demo-data/<same path> committed to a branch, tag or remote, or a hash recorded
 * in data/.demo-install.json, count as demo. Uncommitted demo-data/ edits vouch
 * for nothing. Anything else, including a directory at a demo file path or an
 * install record that is not a small regular file, marks a real-data checkout
 * and is refused unless --allow-mixed is passed.
 */

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, type Dirent } from 'node:fs';
import { constants, copyFile, lstat, mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Processes } from '@fantasy-draft/shared/node';
import { Effect } from 'effect';
import { DATA_DIR, REPO_ROOT } from './model/duckdb.js';
import { io, isEntryPoint, runMain } from './effect-runtime.js';
import {
  decodeDemoProvenance, DEMO_PROVENANCE_FILE, planDemoInstall,
  type DemoFileComparison, type DemoInstallPlan, type DemoProvenance, type RealDataReason,
} from './demo-data-install-plan.js';

const toPosix = (path: string): string => path.split(sep).join('/');

/** Largest data/ file hashed on the strength of an install record alone. */
const MAX_RECORDED_DEMO_BYTES = 2 * 1024 ** 3;
/** Largest install record read; a real one lists a few dozen paths. */
const MAX_PROVENANCE_BYTES = 16 * 1024 * 1024;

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

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

async function listEntries(root: string): Promise<Dirent[]> {
  return readdir(root, { recursive: true, withFileTypes: true }).catch((error: unknown) => {
    if (isMissing(error)) return [];
    throw error;
  });
}

const relativeTo = (root: string, entry: Dirent): string => toPosix(relative(root, join(entry.parentPath, entry.name)));

/**
 * Size of every blob demo-data/<path> has had in a commit reachable from a
 * branch, tag, remote or HEAD, keyed by demo-relative path then blob id. Stashes
 * hold uncommitted work, so they are left out. Each version appears in the tree
 * of the commit that introduced it, which full-history path limiting lists.
 */
async function committedDemoBlobs(repoRoot: string, demoPrefix: string): Promise<Map<string, Map<string, number>>> {
  const commits = (await git(repoRoot, ['log', '--exclude=refs/stash', '--all', '--full-history', '--format=%H', '--', demoPrefix]))
    .split('\n').filter(Boolean);
  const blobs = new Map<string, Map<string, number>>();
  for (const commit of commits) {
    for (const line of (await git(repoRoot, ['ls-tree', '-r', '-l', '-z', '--full-tree', commit, '--', demoPrefix])).split('\0')) {
      const tab = line.indexOf('\t');
      const [, type, blob, size] = line.slice(0, tab).split(/ +/);
      const path = line.slice(tab + 1);
      if (tab === -1 || type !== 'blob' || blob === undefined || !path.startsWith(`${demoPrefix}/`)) continue;
      const file = path.slice(demoPrefix.length + 1);
      blobs.set(file, (blobs.get(file) ?? new Map<string, number>()).set(blob, Number(size)));
    }
  }
  return blobs;
}

/** Reads data/.demo-install.json without following links or reading anything but a small regular file. */
async function readProvenance(path: string): Promise<{ readonly provenance: DemoProvenance; readonly obstruction: RealDataReason | null }> {
  const empty = { provenance: decodeDemoProvenance(null), obstruction: null };
  const info = await lstat(path).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (info === null) return empty;
  if (info.isSymbolicLink()) return { ...empty, obstruction: 'symlink' };
  if (info.isDirectory()) return { ...empty, obstruction: 'directory' };
  if (!info.isFile()) return { ...empty, obstruction: 'special' };
  if (info.size > MAX_PROVENANCE_BYTES) return { ...empty, obstruction: 'oversized' };
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') return null;
    throw error;
  });
  if (handle === null) return { ...empty, obstruction: 'symlink' };
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) return { ...empty, obstruction: 'special' };
    if (opened.size > MAX_PROVENANCE_BYTES) return { ...empty, obstruction: 'oversized' };
    return { provenance: decodeDemoProvenance(await handle.readFile('utf8')), obstruction: null };
  } finally {
    await handle.close();
  }
}

/** Replaces the install record through a sibling temp file, so the old directory entry is never written into. */
async function writeProvenance(dataDir: string, provenance: DemoProvenance): Promise<void> {
  const temp = join(dataDir, `${DEMO_PROVENANCE_FILE}.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, `${JSON.stringify(provenance, null, 2)}\n`, { flag: 'wx' });
    await rename(temp, join(dataDir, DEMO_PROVENANCE_FILE));
  } finally {
    await rm(temp, { force: true });
  }
}

export interface DemoInstallResult {
  readonly plan: DemoInstallPlan;
  readonly copied: readonly string[];
  /** data/-relative paths classified as demo copies. */
  readonly demo: readonly string[];
  /** demo-data/ files left uninstalled because a non-demo entry occupies their path or a parent of it. */
  readonly obstructed: readonly string[];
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

  const { provenance, obstruction } = await readProvenance(join(dataDir, DEMO_PROVENANCE_FILE));
  const demoFiles = (await listEntries(demoDir)).filter(entry => entry.isFile())
    .map(entry => relativeTo(demoDir, entry)).filter(file => file.endsWith('.json'));
  const demoPaths = new Set([...demoFiles, ...history.keys(), ...Object.keys(provenance.files)]);

  const recognised = new Map<string, string>();
  const classify = async (entry: Dirent): Promise<DemoFileComparison | null> => {
    const file = relativeTo(dataDir, entry);
    if (tracked.has(file) || file === DEMO_PROVENANCE_FILE) return null;
    if (entry.isDirectory()) return demoPaths.has(file) ? { file, state: 'real', reason: 'directory' } : null;
    if (entry.isSymbolicLink()) return { file, state: 'real', reason: 'symlink' };
    if (!entry.isFile()) return { file, state: 'real', reason: 'special' };
    const known = history.get(file);
    const recorded = provenance.files[file];
    if (known === undefined && recorded === undefined) return { file, state: 'real', reason: 'unlisted' };
    const info = await lstat(join(dataDir, file));
    if (!info.isFile()) return { file, state: 'real', reason: 'special' };
    const plausible = [...(known?.values() ?? [])].includes(info.size)
      || (recorded !== undefined && info.size <= MAX_RECORDED_DEMO_BYTES);
    if (!plausible) return { file, state: 'real', reason: 'different' };
    const { blob, sha256 } = await digest(join(dataDir, file), objectFormat);
    if (known?.has(blob) !== true && recorded !== sha256) return { file, state: 'real', reason: 'different' };
    recognised.set(file, sha256);
    return { file, state: 'demo' };
  };

  const present = await listEntries(dataDir);
  const presentFiles = new Set(present.map(entry => relativeTo(dataDir, entry)));
  const comparisons: DemoFileComparison[] = [
    ...(obstruction === null ? [] : [{ file: DEMO_PROVENANCE_FILE, state: 'real' as const, reason: obstruction }]),
    ...(await Promise.all(present.map(classify))).filter(entry => entry !== null),
    ...demoFiles.filter(file => !presentFiles.has(file) && !tracked.has(file))
      .map(file => ({ file, state: 'missing' as const })),
  ];
  const demo = comparisons.filter(entry => entry.state === 'demo').map(entry => entry.file).sort();
  const obstructed = comparisons.filter(entry => entry.state === 'real' && demoFiles.includes(entry.file)).map(entry => entry.file);
  const plan = planDemoInstall(comparisons, { allowMixed: options.allowMixed });
  const result = (copied: readonly string[]) => ({ plan, copied, demo, obstructed: [...obstructed].sort() });
  if (plan.kind === 'refuse') return result([]);

  const copied: string[] = [];
  for (const file of plan.files) {
    const target = join(dataDir, file);
    try {
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(demoDir, file), target, constants.COPYFILE_EXCL);
    } catch (error) {
      if (['EEXIST', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        obstructed.push(file);
        continue;
      }
      throw error;
    }
    recognised.set(file, (await digest(target, objectFormat)).sha256);
    copied.push(file);
  }
  if (recognised.size === 0 || obstruction !== null) return result(copied);
  const files = Object.fromEntries([...Object.entries(provenance.files), ...recognised].sort(([a], [b]) => a.localeCompare(b)));
  await mkdir(dataDir, { recursive: true });
  await writeProvenance(dataDir, { version: 1, files });
  return result(copied);
}

const program = Effect.gen(function* () {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const unknown = args.filter((arg) => arg !== '--allow-mixed');
  if (unknown.length > 0) return yield* Effect.fail(new Error(`Unknown argument ${unknown[0]}. Usage: pnpm data:demo:install [--allow-mixed]`));
  const { plan, copied, obstructed } = yield* io(() => installDemoData({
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
  if (obstructed.length > 0) console.log(`Left in place because something else occupies the path: ${obstructed.map(file => `data/${file}`).join(', ')}`);
});

if (isEntryPoint(import.meta.url)) runMain(program, 'Demo data install failed:');
