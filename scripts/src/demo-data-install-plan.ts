/**
 * Why a present, untracked data/ entry is not demo data:
 * - unlisted: no demo-data/ counterpart was ever committed and no demo install wrote it
 * - different: a regular file matching no committed demo-data/ version and no recorded install
 * - symlink: a symbolic link, which a demo install never creates
 * - special: a socket, FIFO or device rather than a regular file
 * - directory: a directory where demo-data/ has a file
 * - oversized: an install record too large to be one the installer wrote
 */
export type RealDataReason = 'unlisted' | 'different' | 'symlink' | 'special' | 'directory' | 'oversized';

/**
 * How one data/ path compares with demo data:
 * - missing: a current demo-data/ file with no data/ entry yet
 * - demo: a regular file whose content matches a committed demo-data/ version or a recorded install
 * - real: anything else, which marks a real-data checkout
 */
export type DemoFileComparison =
  | { readonly file: string; readonly state: 'missing' | 'demo' }
  | { readonly file: string; readonly state: 'real'; readonly reason: RealDataReason };

export type DemoInstallPlan =
  | { readonly kind: 'install'; readonly files: readonly string[] }
  | { readonly kind: 'refuse'; readonly example: string; readonly message: string };

/** Untracked record of the demo files an install wrote or recognised, relative to data/. */
export const DEMO_PROVENANCE_FILE = '.demo-install.json';

export interface DemoProvenance {
  readonly version: 1;
  /** data/-relative path to the sha256 of the demo content found or installed there. */
  readonly files: Readonly<Record<string, string>>;
}

export function decodeDemoProvenance(text: string | null): DemoProvenance {
  if (text === null) return { version: 1, files: {} };
  const value: unknown = JSON.parse(text);
  const files = (value as { files?: unknown } | null)?.files;
  if (typeof value !== 'object' || value === null || (value as { version?: unknown }).version !== 1
    || typeof files !== 'object' || files === null || Array.isArray(files)
    || !Object.values(files).every(hash => typeof hash === 'string')) {
    throw new Error(`data/${DEMO_PROVENANCE_FILE} is not a version 1 demo install record. Delete it if this data/ holds only demo data.`);
  }
  return { version: 1, files: files as Record<string, string> };
}

const REASONS: Record<RealDataReason, (file: string) => string> = {
  unlisted: file => `data/${file} has no committed demo-data/ counterpart`,
  different: file => `data/${file} matches no committed version of demo-data/${file}`,
  symlink: file => `data/${file} is a symbolic link`,
  special: file => `data/${file} is not a regular file`,
  directory: file => `data/${file} is a directory where a demo file belongs`,
  oversized: file => `data/${file} is too large to be a demo install record`,
};

/**
 * Decides whether demo data may fill the gaps in data/. Every untracked data/
 * entry has been classified before this runs; any real one marks a real-data
 * checkout, where mixing demo files in would corrupt the league data. When
 * nothing is missing there is nothing to mix, so it succeeds.
 */
export function planDemoInstall(
  comparisons: readonly DemoFileComparison[],
  options: { readonly allowMixed?: boolean } = {},
): DemoInstallPlan {
  const files = comparisons.filter(entry => entry.state === 'missing').map(entry => entry.file).sort();
  if (files.length === 0) return { kind: 'install', files };
  const real = comparisons
    .flatMap(entry => entry.state === 'real' ? [entry] : [])
    .sort((a, b) => a.file.localeCompare(b.file));
  const [first] = real;
  if (first === undefined || options.allowMixed) return { kind: 'install', files };
  return {
    kind: 'refuse',
    example: first.file,
    message: `data/ looks like a real-data checkout: ${REASONS[first.reason](first.file)}` +
      `${real.length > 1 ? ` (and ${String(real.length - 1)} more)` : ''}. Nothing was copied. ` +
      'Restore missing private files from your backup instead of installing demo data. ' +
      'Pass --allow-mixed only if you really want demo files mixed into this data/.',
  };
}
