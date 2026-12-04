import { execFileSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(import.meta.dirname, '..');
const sourceFile = /\.(?:[cm]?[jt]s|tsx|jsx)$/;

/**
 * data/ files (relative, forward slashes) that tracked source statically
 * imports: static and string-literal dynamic imports, re-exports and require
 * calls whose specifier resolves into data/. Optional data read at runtime is
 * not required, so a real checkout without an optional signal still passes.
 */
export async function importedLocalData(root = projectRoot) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(file => sourceFile.test(file));
  const dataDir = path.join(root, 'data');
  const required = new Set();
  for (const file of tracked) {
    const text = await readFile(path.join(root, file), 'utf8').catch(() => null);
    if (text === null || !text.includes('data/')) continue;
    for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const target = path.resolve(root, path.dirname(file), fileName);
      const relative = path.relative(dataDir, target);
      if (!relative.startsWith('..') && !path.isAbsolute(relative)) required.add(relative.split(path.sep).join('/'));
    }
  }
  return [...required].sort();
}

/** Imported data/ files that are missing. */
export async function missingLocalData(root = projectRoot) {
  const files = await importedLocalData(root);
  const present = await Promise.all(files.map(file => access(path.join(root, 'data', file)).then(() => true, () => false)));
  return files.filter((_, index) => !present[index]);
}

export function missingLocalDataMessage(missing) {
  return `data/ is missing ${missing.length} file${missing.length === 1 ? '' : 's'} that tracked source imports, for example data/${missing[0]}.\n` +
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
