import { access, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const projectRoot = path.resolve(import.meta.dirname, '..');

/** Demo JSON files (relative, forward slashes) whose data/ counterpart is missing. */
export async function missingLocalData(root = projectRoot) {
  const demo = path.join(root, 'demo-data');
  const entries = await readdir(demo, { recursive: true, withFileTypes: true });
  const files = entries.filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => path.relative(demo, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
  const present = await Promise.all(files.map(file => access(path.join(root, 'data', file)).then(() => true, () => false)));
  return files.filter((_, index) => !present[index]);
}

export function missingLocalDataMessage(missing) {
  return `data/ is missing ${missing.length} file${missing.length === 1 ? '' : 's'} that demo-data/ provides, for example data/${missing[0]}.\n` +
    'Fresh clone or CI: run `pnpm data:demo:install`. Real-data checkout: restore the files from your backup.';
}

export async function requireLocalData(root = projectRoot) {
  const missing = await missingLocalData(root);
  if (!missing.length) return 0;
  console.error(missingLocalDataMessage(missing));
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await requireLocalData();
}
