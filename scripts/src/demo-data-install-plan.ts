/** How an existing data/ file compares with its demo-data/ counterpart. */
export type DemoFileState = 'missing' | 'identical' | 'different';

export interface DemoFileComparison {
  /** Path relative to demo-data/ and data/. */
  readonly file: string;
  readonly state: DemoFileState;
  /** True when data/<file> is a Git-tracked catalog file, which every clone has and which may legitimately differ from demo. */
  readonly tracked?: boolean;
}

export type DemoInstallPlan =
  | { readonly kind: 'install'; readonly files: readonly string[] }
  | { readonly kind: 'refuse'; readonly example: string; readonly message: string };

/**
 * Decides whether demo data may fill the gaps in data/. A data/ file that shares
 * a demo path but not its content marks a real-data checkout, where mixing demo
 * files in would corrupt the league data. Tracked data/ files ship with every
 * clone, so only private files count. Empty and demo-only data/ trees install.
 */
export function planDemoInstall(
  comparisons: readonly DemoFileComparison[],
  options: { readonly allowMixed?: boolean } = {},
): DemoInstallPlan {
  const files = comparisons.filter(entry => entry.state === 'missing').map(entry => entry.file).sort();
  const real = comparisons.filter(entry => entry.state === 'different' && !entry.tracked).map(entry => entry.file).sort();
  const [example] = real;
  if (example === undefined || options.allowMixed) return { kind: 'install', files };
  return {
    kind: 'refuse',
    example,
    message: `data/ looks like a real-data checkout: data/${example} differs from demo-data/${example}` +
      `${real.length > 1 ? ` (and ${String(real.length - 1)} more)` : ''}. Nothing was copied. ` +
      'Restore missing private files from your backup instead of installing demo data. ' +
      'Pass --allow-mixed only if you really want demo files mixed into this data/.',
  };
}
