/**
 * How an existing data/ file compares with demo data:
 * - missing: a demo file with no data/ copy yet
 * - identical: byte-identical to its demo-data/ counterpart
 * - installed: matches the hash a previous demo install recorded, so it is a demo copy even if demo-data/ changed since
 * - different: differs from its demo-data/ counterpart and was not installed as demo
 * - unmatched: a private data/ file with no demo-data/ counterpart that no demo install wrote
 */
export type DemoFileState = 'missing' | 'identical' | 'installed' | 'different' | 'unmatched';

export interface DemoFileComparison {
  /** Path relative to demo-data/ and data/, with / separators. */
  readonly file: string;
  readonly state: DemoFileState;
  /** True when data/<file> is a Git-tracked catalog file, which every clone has and which may legitimately differ from demo. */
  readonly tracked?: boolean;
}

export type DemoInstallPlan =
  | { readonly kind: 'install'; readonly files: readonly string[] }
  | { readonly kind: 'refuse'; readonly example: string; readonly message: string };

/** Untracked record of the demo files an install wrote, relative to data/. */
export const DEMO_PROVENANCE_FILE = '.demo-install.json';

export interface DemoProvenance {
  readonly version: 1;
  /** data/-relative path to the sha256 of the demo content installed there. */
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

/**
 * Decides whether demo data may fill the gaps in data/. Any present private
 * data/ file that is neither byte-identical to demo nor recorded as a demo
 * install marks a real-data checkout, where mixing demo files in would corrupt
 * the league data. Tracked data/ files ship with every clone, so only private
 * files count. When nothing is missing there is nothing to mix, so it succeeds.
 */
export function planDemoInstall(
  comparisons: readonly DemoFileComparison[],
  options: { readonly allowMixed?: boolean } = {},
): DemoInstallPlan {
  const files = comparisons.filter(entry => entry.state === 'missing').map(entry => entry.file).sort();
  if (files.length === 0) return { kind: 'install', files };
  const real = comparisons
    .filter(entry => (entry.state === 'different' || entry.state === 'unmatched') && !entry.tracked)
    .sort((a, b) => a.file.localeCompare(b.file));
  const [first] = real;
  if (first === undefined || options.allowMixed) return { kind: 'install', files };
  const example = first.file;
  const reason = first.state === 'different'
    ? `data/${example} differs from demo-data/${example}`
    : `data/${example} is private data with no demo-data/ counterpart`;
  return {
    kind: 'refuse',
    example,
    message: `data/ looks like a real-data checkout: ${reason}` +
      `${real.length > 1 ? ` (and ${String(real.length - 1)} more)` : ''}. Nothing was copied. ` +
      'Restore missing private files from your backup instead of installing demo data. ' +
      'Pass --allow-mixed only if you really want demo files mixed into this data/.',
  };
}
