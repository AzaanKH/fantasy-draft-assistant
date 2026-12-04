import { execFileSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const projectRoot = path.resolve(import.meta.dirname, '..');
const sourceFile = /\.(?:[cm]?[jt]s|tsx|jsx)$/;

const scriptKind = file => /\.[cm]?tsx$|\.jsx$/.test(file) ? ts.ScriptKind.TSX
  : /\.[cm]?ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;

const isFunctionScope = node => ts.isFunctionLike(node) || ts.isSourceFile(node) || ts.isModuleBlock(node) || ts.isClassStaticBlockDeclaration(node);

function bindingNames(name, names) {
  if (ts.isIdentifier(name)) names.add(name.text);
  else for (const element of name.elements) if (!ts.isOmittedExpression(element)) bindingNames(element.name, names);
}

/** Names a scope node binds directly, with var declarations hoisted to the enclosing function or file. */
function scopeNames(node) {
  const names = new Set();
  const declare = statement => {
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) bindingNames(declaration.name, names);
    else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) names.add(statement.name.text);
    else if (ts.isImportEqualsDeclaration(statement)) names.add(statement.name.text);
    else if (ts.isImportDeclaration(statement) && statement.importClause) {
      const { name, namedBindings } = statement.importClause;
      if (name) names.add(name.text);
      if (namedBindings && ts.isNamespaceImport(namedBindings)) names.add(namedBindings.name.text);
      else if (namedBindings) for (const element of namedBindings.elements) names.add(element.name.text);
    }
  };
  const hoistVars = child => {
    if (isFunctionScope(child)) return;
    if (ts.isVariableDeclarationList(child) && !(child.flags & ts.NodeFlags.BlockScoped)) {
      for (const declaration of child.declarations) bindingNames(declaration.name, names);
    }
    ts.forEachChild(child, hoistVars);
  };
  if (ts.isFunctionLike(node)) {
    for (const parameter of node.parameters) bindingNames(parameter.name, names);
    if ((ts.isFunctionExpression(node) || ts.isClassExpression(node)) && node.name) names.add(node.name.text);
  }
  if (ts.isCatchClause(node) && node.variableDeclaration) bindingNames(node.variableDeclaration.name, names);
  if ((ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node))
    && node.initializer && ts.isVariableDeclarationList(node.initializer)) {
    for (const declaration of node.initializer.declarations) bindingNames(declaration.name, names);
  }
  const statements = ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node) ? node.statements
    : ts.isCaseBlock(node) ? node.clauses.flatMap(clause => clause.statements) : [];
  for (const statement of statements) declare(statement);
  if (isFunctionScope(node)) ts.forEachChild(node, hoistVars);
  return names;
}

/** True when `require` at this node is the global one rather than a local binding. */
function isGlobalRequire(node, cache) {
  for (let scope = node.parent; scope; scope = scope.parent) {
    let names = cache.get(scope);
    if (!names) cache.set(scope, names = scopeNames(scope));
    if (names.has('require')) return false;
  }
  return true;
}

/**
 * Module specifiers a source file loads: import/export declarations, string-literal
 * `import()`, `import x = require()` and calls to the unshadowed global `require`.
 * Text in comments, strings, JSX or `obj.require()` is not a module load.
 */
export function moduleSpecifiers(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const specifiers = [];
  const cache = new Map();
  const literal = node => node && ts.isStringLiteralLike(node) ? node.text : null;
  const visit = node => {
    let specifier = null;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = literal(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) specifier = literal(node.moduleReference.expression);
    else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) specifier = literal(node.arguments[0]);
      else if (ts.isIdentifier(node.expression) && node.expression.text === 'require' && isGlobalRequire(node, cache)) specifier = literal(node.arguments[0]);
    }
    if (specifier !== null) specifiers.push(specifier);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

/**
 * data/ files (relative, forward slashes) that tracked source loads as modules
 * (see moduleSpecifiers) whose specifier resolves into data/. Optional data read
 * at runtime is not required, so a real checkout without an optional signal
 * still passes.
 */
export async function importedLocalData(root = projectRoot) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(file => sourceFile.test(file));
  const dataDir = path.join(root, 'data');
  const required = new Set();
  for (const file of tracked) {
    const text = await readFile(path.join(root, file), 'utf8').catch(() => null);
    if (text === null || !text.includes('data/')) continue;
    for (const specifier of moduleSpecifiers(file, text)) {
      if (!specifier.startsWith('.')) continue;
      const target = path.resolve(root, path.dirname(file), specifier);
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
