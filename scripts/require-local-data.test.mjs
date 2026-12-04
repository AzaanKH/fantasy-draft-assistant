import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importedLocalData, missingLocalData, missingLocalDataMessage, moduleSpecifiers, requireLocalData } from './require-local-data.mjs';

const temporaryRoots = [];
afterEach(async () => { await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

const importer = `import a from '../data/a.json' with { type: 'json' };
// import ignored from '../data/commented.json';
export { default as b } from '../data/league-history/b.json';
const c = await import('../data/c.json');
const d = require('../data/d.json');
import e from '../demo-data/e.json';
`;

/** A git checkout whose tracked src/use.ts imports data/a, b, c and d; untracked source never counts. */
async function checkout({ demo = [], data = [] }) {
  const root = await mkdtemp(path.join(tmpdir(), 'draft-local-data-'));
  temporaryRoots.push(root);
  const write = async (file, content) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  };
  await write('src/use.ts', importer);
  await write('src/untracked.ts', "import x from '../data/untracked.json';\n");
  for (const file of demo) await write(path.join('demo-data', file), '{}');
  for (const file of data) await write(path.join('data', file), '{}');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', 'src/use.ts'], { cwd: root });
  return root;
}

const imported = ['a.json', 'c.json', 'd.json', 'league-history/b.json'];

describe('local data preflight', () => {
  it('requires exactly the data files tracked source imports', async () => {
    const root = await checkout({});
    expect(await importedLocalData(root)).toEqual(imported);
  });

  it('passes a real checkout that lacks an optional demo file nothing imports', async () => {
    const root = await checkout({ demo: [...imported, 'predictions.json'], data: imported });
    expect(await missingLocalData(root)).toEqual([]);
    expect(await requireLocalData(root)).toBe(0);
  });

  it('fails a fresh clone with the count, one example and both remedies', async () => {
    const root = await checkout({ demo: imported, data: ['c.json', 'd.json'] });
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

  it('finds the data files this repository imports', async () => {
    const files = await importedLocalData();
    expect(files).toContain('fantasypros-snapshot.json');
    expect(files).not.toContain('predictions.json');
  });
});

describe('moduleSpecifiers', () => {
  it('reads every module-loading form', () => {
    expect(moduleSpecifiers('a.ts', importer)).toEqual(['../data/a.json', '../data/league-history/b.json', '../data/c.json', '../data/d.json', '../demo-data/e.json']);
    expect(moduleSpecifiers('a.ts', "import f = require('../data/f.json');\nexport * from '../data/g.json';")).toEqual(['../data/f.json', '../data/g.json']);
  });

  it('ignores specifier-like text in JSX, comments and strings', () => {
    const text = `const help = "import x from '../data/string.json'";
/* require('../data/block-comment.json') */
export const View = () => <p>import x from '../data/jsx.json'; require('../data/jsx-call.json')</p>;
const template = \`import('../data/template.json')\`;
`;
    expect(moduleSpecifiers('view.tsx', text)).toEqual([]);
  });

  it('ignores member calls and shadowed require bindings', () => {
    const text = `loader.require('../data/member.json');
function load(require) { return require('../data/parameter.json'); }
{ const require = (path) => path; require('../data/block.json'); }
function hoisted() { if (true) { var require = String; } return require('../data/var.json'); }
import { require as req } from 'loader';
const real = require('../data/real.json');
`;
    expect(moduleSpecifiers('load.js', text)).toEqual(['loader', '../data/real.json']);
  });
});
