import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Guards shared's NodeNext configuration: consumers must load the built package
// under plain Node, and its types must actually resolve (not silently become `any`).
const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function consumerDiagnostics(source: string): { code: number; message: string }[] {
  const fileName = join(SCRIPTS_DIR, 'src', '__shared-contract-probe__.ts');
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  };
  const baseHost = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...baseHost,
    fileExists: (path) => path === fileName || baseHost.fileExists(path),
    readFile: (path) => (path === fileName ? source : baseHost.readFile(path)),
    getSourceFile: (path, languageVersion, ...rest) =>
      path === fileName
        ? ts.createSourceFile(path, source, languageVersion)
        : baseHost.getSourceFile(path, languageVersion, ...rest),
  };

  const program = ts.createProgram([fileName], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .filter((diagnostic) => diagnostic.file?.fileName === fileName)
    .map((diagnostic) => ({
      code: diagnostic.code,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    }));
}

describe('@fantasy-draft/shared package contract', () => {
  it('keeps the complete emitted draft import graph Effect-free, including dormant dynamic imports', () => {
    const output = execFileSync(process.execPath, [join(SCRIPTS_DIR, 'check-draft-effect.mjs')], { encoding: 'utf8' });
    expect(output).toContain('Built shared/draft Effect-free graph passed');
  });

  const subpaths = ['draft', 'catalog', 'league', 'node', 'sync', 'units', 'http'];

  it('rejects the root and undeclared deep paths in plain Node', () => {
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
const errors = [];
for (const path of ['', '/draft/calculations/recommendations']) {
  try {
    await import('@fantasy-draft/shared' + path);
    errors.push('resolved');
  } catch (error) {
    errors.push(error.code);
  }
}
console.log(JSON.stringify(errors));
`], { cwd: SCRIPTS_DIR, encoding: 'utf8' });
    expect(JSON.parse(output)).toEqual(Array(2).fill('ERR_PACKAGE_PATH_NOT_EXPORTED'));
  });

  it('loads every exact subpath and every declared runtime export from built output', () => {
    const manifest = JSON.parse(readFileSync(join(SCRIPTS_DIR, '..', 'shared', 'package.json'), 'utf8'));
    expect(Object.keys(manifest.exports).sort()).toEqual(subpaths.map(subpath => `./${subpath}`).sort());
    expect(manifest).not.toHaveProperty('main');
    expect(manifest).not.toHaveProperty('types');
    const expected = Object.fromEntries(subpaths.map(subpath => {
      const source = readFileSync(join(SCRIPTS_DIR, '..', 'shared', 'src', subpath, 'index.ts'), 'utf8');
      const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true);
      const names = file.statements.flatMap(node =>
        ts.isExportDeclaration(node) && !node.isTypeOnly && node.exportClause && ts.isNamedExports(node.exportClause)
          ? node.exportClause.elements.filter(element => !element.isTypeOnly).map(element => element.name.text)
          : []);
      return [subpath, names.sort()];
    }));
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
const { registerHooks } = await import('node:module');
const plainImports = [];
const hook = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'effect' || specifier.startsWith('effect/') || specifier.startsWith('@effect/')) plainImports.push(specifier);
  return nextResolve(specifier, context);
} });
for (const subpath of ['league', 'draft', 'units', 'sync', 'http', 'node']) await import('@fantasy-draft/shared/' + subpath);
hook.deregister();
const exports = {};
for (const subpath of ${JSON.stringify(subpaths)}) {
  exports[subpath] = Object.keys(await import('@fantasy-draft/shared/' + subpath)).sort();
}
const sync = await import('@fantasy-draft/shared/sync');
console.log(JSON.stringify({ exports, plainImports, route: sync.parseDraftRoomUrl('https://sleeper.com/draft/nfl/demo') }));
`], { cwd: SCRIPTS_DIR, encoding: 'utf8' });
    expect(JSON.parse(output)).toEqual({
      exports: expected,
      plainImports: [],
      route: { isInDraftRoom: true, provider: 'sleeper', draftId: 'demo' },
    });
  });

  it('loads the helpers used by draft consumers without loading Effect', () => {
    const consumers = [
      ['web-app/src/hooks/useDraftSync.ts', 'isValidDraftSyncId', ['sleeper', 'Draft_1-abc']],
      ['web-app/src/stores/draftStore.ts', 'isDraftSessionIdentity', [{ provider: 'espn', draftId: '4242' }]],
      ['web-app/src/features/league-setup/LeagueSetupDialog.tsx', 'isQuickMockPreferences', [{ totalTeams: 12, totalRounds: 15, reception: 1, passingTouchdown: 4 }]],
    ] as const;
    const probes = consumers.map(([path, name, args]) => {
      const source = readFileSync(join(SCRIPTS_DIR, '..', path), 'utf8');
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      const owner = file.statements.find(node => ts.isImportDeclaration(node) &&
        node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings) &&
        node.importClause.namedBindings.elements.some(element => element.name.text === name));
      if (!owner || !ts.isImportDeclaration(owner) || !ts.isStringLiteral(owner.moduleSpecifier)) throw new Error(`No import owner for ${name} in ${path}`);
      return { owner: owner.moduleSpecifier.text, name, args };
    });
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
const { registerHooks } = await import('node:module');
const effects = [];
const hook = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'effect' || specifier.startsWith('effect/') || specifier.startsWith('@effect/')) effects.push(specifier);
  return nextResolve(specifier, context);
} });
const accepted = [];
for (const probe of ${JSON.stringify(probes)}) {
  const helpers = await import(probe.owner);
  accepted.push(helpers[probe.name](...probe.args));
}
hook.deregister();
console.log(JSON.stringify({ effectLoads: effects.length, accepted }));
`], { cwd: SCRIPTS_DIR, encoding: 'utf8' });
    expect(JSON.parse(output)).toEqual({ effectLoads: 0, accepted: [true, true, true] });
  });

  it('loads simple stored preferences and connections without loading Effect', () => {
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
const { registerHooks } = await import('node:module');
const { register } = await import('tsx/esm/api');
const unregister = register({ tsconfig: '../web-app/tsconfig.json' });
const effects = [];
const hook = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'effect' || specifier.startsWith('effect/') || specifier.startsWith('@effect/')) effects.push(specifier);
  return nextResolve(specifier, context);
} });
globalThis.localStorage = { getItem: () => JSON.stringify({ profile: 'primary-league', quickMock: { totalTeams: 12, totalRounds: 15, reception: 1, passingTouchdown: 4 } }) };
const connections = await import('../web-app/src/workspace/connection-hints.ts');
const preferences = await import('../web-app/src/stores/leagueSetupStore.ts');
const connection = connections.parseStoredDraftSyncConnection(JSON.stringify({ provider: 'sleeper', draftId: 'Draft_1-abc', draftPosition: null }));
const rejected = connections.parseStoredDraftSyncConnection(JSON.stringify({ provider: 'sleeper', draftId: 'Draft_1-abc', draftPosition: 0 }));
hook.deregister();
unregister();
console.log(JSON.stringify({ effectLoads: effects.length, connection, rejected, profile: preferences.useLeagueSetupStore.getState().profile }));
`], { cwd: SCRIPTS_DIR, encoding: 'utf8' });
    expect(JSON.parse(output)).toEqual({ effectLoads: 0, connection: { provider: 'sleeper', draftId: 'Draft_1-abc', draftPosition: null }, rejected: null, profile: 'primary-league' });
  });

  it('resolves the public declarations for a strict NodeNext consumer', () => {
    const imports = subpaths.flatMap(subpath => {
      const source = readFileSync(join(SCRIPTS_DIR, '..', 'shared', 'src', subpath, 'index.ts'), 'utf8');
      const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true);
      return file.statements.flatMap(node =>
        ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)
          ? node.exportClause.elements.map(({ name }) =>
            `import type { ${name.text} as ${subpath}_${name.text} } from '@fantasy-draft/shared/${subpath}';`)
          : []);
    });
    // Compile one consumer against the built package. An unused @ts-expect-error
    // catches declarations that silently widened to any.
    expect(consumerDiagnostics(`
${imports.join('\n')}
// @ts-expect-error The package exposes only named subpaths.
import type * as Shared from '@fantasy-draft/shared';
import { CATALOG, catalogPath } from '@fantasy-draft/shared/catalog';
import { DraftSyncEngine } from '@fantasy-draft/shared/sync';
catalogPath(CATALOG.identities);
// @ts-expect-error Handles must come from the catalog.
catalogPath(Symbol('unregistered'));
const engine = new DraftSyncEngine('sleeper', 'draft-1');
engine.getSnapshot();
// @ts-expect-error An untyped engine would accept arbitrary methods.
engine.notARealMethod();
// The built declarations must retain the unit brands.
type Closed<T extends false> = T;
type DistinctShares = Closed<units_Percent extends units_Probability ? true : false>;
type DistinctRanks = Closed<units_Rank extends units_Vor ? true : false>;
type BrandedProbability = Closed<number extends units_Probability ? true : false>;
type BrandedPercent = Closed<number extends units_Percent ? true : false>;
type BrandedRank = Closed<number extends units_Rank ? true : false>;
type BrandedVor = Closed<number extends units_Vor ? true : false>;
${['sync_DraftMetadata', 'sync_DraftPickEvent', 'sync_EspnDraftSnapshot', 'sync_DraftSyncSnapshot',
    'sync_DraftSyncUpdate', 'sync_SleeperDraftPick', 'sync_SleeperDraftMetadata', 'sync_DraftSessionSummary',
    'draft_ShadowRecommendationEvent', 'draft_ShadowRecommendation'].map(name =>
    `type ${name}Closed = Closed<string extends keyof ${name} ? true : false>;`).join('\n')}
declare const shadow: draft_ShadowRecommendationEvent;
// @ts-expect-error The nested context must also reject misspelled fields.
shadow.context.leagueSetingsFingerprint;
`)).toEqual([]);
  });
});
