import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMMANDS } from '../cli/src/commands.ts';
import { catalogMetadata, catalogRetentionMetadata } from '../shared/src/catalog/manifest.ts';
import agentRules, { baselineRuleIds } from './agent-lint-rules.mjs';
import eslintConfig from '../eslint.config.js';
import { jsonAllowances, referenceImages, goldenSnapshots, sourceAssets, maxTrackedBytes } from './check-tracked-data.mjs';
import { maxPrFiles } from './check-pr-size.mjs';
import { trackedFiles } from './tracked-files.mjs';

const projectRoot = path.resolve(import.meta.dirname, '..');
const cell = value => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
const code = value => `\`${value}\``;
const table = (headers, rows) => [headers, headers.map(() => '---'), ...rows]
  .map(row => `| ${row.map(cell).join(' | ')} |`).join('\n');

export function documentationSections({ commands = COMMANDS, catalog = catalogMetadata(), rules = agentRules.rules,
  retention = catalogRetentionMetadata(), baselineIds = baselineRuleIds, config = eslintConfig } = {}) {
  const commandRows = Object.entries(commands).flatMap(([name, command]) => {
    if (!command.help?.trim() || !command.examples?.length) throw new Error(`Command ${name} needs help and documentation examples in cli/src/commands.ts.`);
    return command.examples.map(example => {
      if (example.command.split(' ')[1] !== name || !example.task || !example.result) {
        throw new Error(`Command ${name} has an invalid documentation example in cli/src/commands.ts.`);
      }
      return [example.task, code(example.command), example.result];
    });
  });
  const paths = new Set();
  const catalogRows = catalog.map(entry => {
    if (!entry.path || paths.has(entry.path) || !['all', 'local', 'none'].includes(entry.browser) ||
        !['tracked', 'private'].includes(entry.classification) || !entry.source?.trim() || !entry.notes?.trim()) {
      throw new Error(`Catalog entry ${entry.path ?? '(missing path)'} needs unique path, browser, classification, source, and notes in shared/src/catalog/manifest.ts.`);
    }
    paths.add(entry.path);
    return [code(entry.path), entry.source, entry.notes, code(entry.browser), entry.classification];
  });
  const retentionRows = [
    ...retention.trackedPaths.map(path => [code(path), 'Exact path', 'tracked']),
    ...retention.privatePrefixes.map(path => [code(path), 'Prefix', 'private']),
  ];
  const ruleNames = Object.keys(rules).sort();
  const ruleRows = ruleNames.map(name => {
    const rule = rules[name];
    const id = `agent/${name}`;
    if (!rule.meta?.docs?.description?.trim()) throw new Error(`${id} needs meta.docs.description in scripts/agent-lint-rules.mjs.`);
    if (!rule.meta.docs.hint?.trim()) throw new Error(`${id} needs meta.docs.hint in scripts/agent-lint-rules.mjs.`);
    return [code(id), rule.meta.docs.description, rule.meta.docs.hint, baselineIds.includes(id) ? 'Occurrences in eslint-baseline.json' : 'No allowance'];
  });
  const scopes = ruleNames.map(name => {
    const id = `agent/${name}`;
    const blocks = config.filter(block => {
      const setting = block.rules?.[id];
      return ['error', 'warn', 1, 2].includes(Array.isArray(setting) ? setting[0] : setting);
    });
    if (!blocks.length) throw new Error(`${id} has no enabled config block in eslint.config.js.`);
    return `- ${code(id)} applies to ${blocks.map(block => `${(block.files ?? ['**/*']).map(code).join(', ')}${block.ignores?.length ? `, excluding ${block.ignores.map(code).join(', ')}` : ''}`).join('; ')}.`;
  }).join('\n');
  const ruleTable = table(['Rule', 'Enforced behavior', 'Fix hint', 'Baseline policy'], ruleRows);
  return [
    { file: 'docs/reference/cli-commands.md', title: 'CLI commands', content: table(['Task', 'Command', 'Result'], commandRows) },
    { file: 'docs/reference/data-catalog.md', title: 'Data catalog', content: `Browser exposure is \`all\` for local and demo builds, \`local\` for local builds only, and \`none\` for neither.\n\n${table(['Artifact', 'Source', 'Notes', 'Browser', 'Retention'], catalogRows)}\n\nAdditional retention rules come from the same manifest. Exact tracked exceptions take precedence over private prefixes. Unknown paths and paths with empty, \`.\`, or \`..\` segments have no classification.\n\n${table(['Path', 'Match', 'Retention'], retentionRows)}` },
    { file: 'docs/reference/repository-policy.md', title: 'Repository policy', content: `The tracked-tree leak scan reads every Git-tracked regular file, including ASCII patterns in binary content. Tracked symlinks and unreadable files fail. Diagnostics redact matched content. Each existing allowance records a content fingerprint and a reason in \`tracked-leak-baseline.json\`; additional occurrences still fail.\n\nTracked files have a ${maxTrackedBytes}-byte limit, including catalog data and source files. The two exact reference artwork paths below have an ${8 * maxTrackedBytes}-byte limit. \`data/\` and \`demo-data/\` must have a tracked catalog classification. Other generated data kinds, raw exports, databases and binary assets fail outside the exact paths below. JSON outside these paths is limited to registered workspace package and TypeScript configuration files.\n\n${table(['Exact allowed path', 'Reason'], [...jsonAllowances, ...referenceImages, ...goldenSnapshots, ...sourceAssets].map(([file, reason]) => [code(file), reason]))}\n\nPR CI compares the event base and head using their merge base and rename detection. At most ${maxPrFiles} changed files are allowed; a rename counts once. Local use is \`pnpm check:pr-size --base <commit> --head <commit>\`. Without an event or explicit commits, it reports that size was not checked. The CI checkout fetches the complete commit graph. The repository owner can waive the limit for one PR by adding the \`size-waived\` label; the step is skipped for that PR only.\n\nExtension builds check all four emitted UI roots and their static and dynamic chunk closure for Effect module identities. Classic content scripts must also be self-contained; the background worker may use Effect. Web data boundaries may use Effect. Built-package contracts check the emitted static and dynamic import closure of \`@fantasy-draft/shared/draft\` for Effect, including dormant dynamic imports. Node module-loader imports and getBuiltinModule access are rejected in this plain closure. Missing modules, nonliteral imports and unresolved nonbuiltin external dependencies fail closed. Run \`pnpm check:draft-effect\` after building shared; runtime contracts also keep \`/http\` Effect-free.` },
    { file: 'docs/reference/lint-rules.md', title: 'Lint rules', content: `Descriptions come from each rule's \`meta.docs\`. Baseline eligibility comes from \`baselineRuleIds\` in \`scripts/agent-lint-rules.mjs\`. The lint wrapper allows exact occurrence fingerprints only for ${baselineIds.map(code).join(', ')}. All other rules have no baseline allowance. Rule visitors report violations independently of that wrapper.\n\n${ruleTable}\n\nThe following scopes come from \`eslint.config.js\`. Global ESLint ignores also apply.\n\n${scopes}` },
  ];
}

export const generatedNotice = 'Generated by `pnpm docs:generate`; `pnpm docs:check` rejects drift.';

export function renderGeneratedFile({ title, content }) {
  return `${generatedNotice}\n\n# ${title}\n\n${content}\n`;
}

export async function generateDocs({ root = projectRoot, check = false, sections = documentationSections() } = {}) {
  const updates = await Promise.all(sections.map(async section => {
    const target = path.join(root, section.file);
    const original = await readFile(target, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    return { target, file: section.file, original, generated: renderGeneratedFile(section) };
  }));
  const changed = updates.filter(update => update.original !== update.generated);
  if (check && changed.length) {
    const describe = update => update.original === null ? `${update.file} (missing)` : update.file;
    throw new Error(`Generated documentation drift in ${changed.map(describe).join(', ')}. Run pnpm docs:generate and commit the generated files.`);
  }
  if (!check) {
    await Promise.all(changed.map(async update => {
      await mkdir(path.dirname(update.target), { recursive: true });
      await writeFile(update.target, update.generated);
    }));
  }
  return changed.map(update => update.file);
}

const fencePattern = /^ {0,3}(`{3,}|~{3,})/;
const linkPattern = /!?\[((?:[^[\]\\]|\\.|\[(?:[^[\]\\]|\\.)*\])*)\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const definitionPattern = /^ {0,3}\[[^\]]+\]:\s*(<[^>\n]*>|\S+)/;

const listMarkerPattern = /^( *)([-*+]|\d{1,9}[.)])( {1,4}|$)/;
const indentWidth = line => {
  let width = 0;
  for (const character of line) {
    if (character === ' ') width += 1;
    else if (character === '\t') width += 4 - width % 4;
    else break;
  }
  return width;
};
/** Blank inline code spans, keeping length and newlines so offsets and line numbers hold. */
const blankCodeSpans = text => text.replace(/(`+)(?:(?!\1)[\s\S])+?\1/g, span => span.replace(/[^\n]/g, ' '));

/**
 * Prose lines: outside fenced and indented code blocks and HTML comments, with inline code
 * spans blanked (across the lines of a paragraph) so their contents are not parsed.
 * Consecutive non-blank lines share a `paragraph` id so links split across lines resolve.
 */
function proseLines(text) {
  const lines = [];
  let fence = null;
  let inComment = false;
  let listIndent = 0;
  let previous = 'blank';
  let paragraph = 0;
  text.split('\n').forEach((raw, index) => {
    const blank = !raw.trim();
    if (!inComment) {
      const opener = raw.match(fencePattern);
      if (fence) {
        if (opener && opener[1][0] === fence[0] && opener[1].length >= fence.length && !raw.slice(opener[0].length).trim()) fence = null;
        previous = 'code';
        return;
      }
      if (opener) {
        fence = opener[1];
        previous = 'code';
        return;
      }
      const indent = indentWidth(raw);
      const marker = raw.match(listMarkerPattern);
      if (!blank && indent >= listIndent + 4 && previous !== 'prose' && !(marker && indent < listIndent + 4)) {
        previous = 'code';
        return;
      }
      if (marker && marker[1].length < listIndent + 4) listIndent = marker[1].length + marker[2].length + Math.max(marker[3].length, 1);
      else if (!blank && previous !== 'prose' && indent < listIndent) listIndent = 0;
    }
    // HTML comments, which may span lines; code spans may hide a literal <!--.
    let visible = '';
    let rest = raw;
    while (rest) {
      if (inComment) {
        const close = rest.indexOf('-->');
        if (close === -1) { visible += ' '.repeat(rest.length); rest = ''; break; }
        visible += ' '.repeat(close + 3);
        rest = rest.slice(close + 3);
        inComment = false;
        continue;
      }
      const open = blankCodeSpans(rest).indexOf('<!--');
      if (open === -1) { visible += rest; rest = ''; break; }
      visible += rest.slice(0, open);
      rest = rest.slice(open);
      inComment = true;
    }
    const prose = !blank && visible.trim() !== '';
    if (prose && previous !== 'prose') paragraph += 1;
    previous = blank ? 'blank' : prose ? 'prose' : previous;
    if (prose) lines.push({ number: index + 1, raw, text: visible, paragraph });
  });
  for (const group of Object.values(Object.groupBy(lines, line => line.paragraph))) {
    blankCodeSpans(group.map(line => line.text).join('\n')).split('\n').forEach((text, index) => { group[index].text = text; });
  }
  return lines;
}

/** GitHub's heading anchor: rendered text, lowercased, punctuation dropped, spaces to hyphens, duplicates numbered. */
export function headingAnchors(text) {
  const anchors = new Set();
  const counts = new Map();
  const add = heading => {
    const base = heading
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/[*`]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
      .replace(/ /g, '-');
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    anchors.add(seen ? `${base}-${seen}` : base);
  };
  const lines = proseLines(text);
  lines.forEach((line, index) => {
    const atx = line.raw.match(/^ {0,3}#{1,6}(?:\s+(.*?))?(?:\s+#+)?\s*$/);
    if (atx) return add(atx[1] ?? '');
    const previous = lines[index - 1];
    if (/^ {0,3}(=+|-+)\s*$/.test(line.text) && previous?.number === line.number - 1 && previous.raw.trim() &&
        !/^ {0,3}(#|>|[-*+]\s|\d+[.)]\s|\|)/.test(previous.raw)) add(previous.raw.trim());
    for (const match of line.text.matchAll(/<a\s[^>]*\b(?:name|id)=["']([^"']+)["']/gi)) anchors.add(match[1]);
  });
  return anchors;
}

/** Link and image targets in a paragraph's lines, with the line each starts on. */
function linkTargets(lines) {
  const text = lines.map(line => line.text).join('\n');
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.text.length + 1;
  }
  const lineAt = position => lines[starts.findLastIndex(start => start <= position)].number;
  const targets = [];
  const scan = (part, base) => {
    for (const match of part.matchAll(linkPattern)) {
      targets.push({ offset: base + match.index, target: match[2] });
      scan(match[1], base + match.index + 1);
    }
  };
  scan(text, 0);
  lines.forEach((line, index) => {
    const definition = line.text.match(definitionPattern);
    if (definition) targets.push({ offset: starts[index], target: definition[1] });
  });
  return targets.sort((a, b) => a.offset - b.offset)
    .map(({ offset: position, target }) => ({ line: lineAt(position), target: target.replace(/^<(.*)>$/, '$1') }));
}

const isExternal = target => /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//');

/** Every relative markdown link or image in `files` (repo-relative paths) that names a missing file or heading. */
export async function markdownLinkFailures({ root = projectRoot, files } = {}) {
  const sources = files ?? (await trackedFiles(root)).map(file => file.path)
    .filter(file => file.endsWith('.md') && !file.split('/').includes('node_modules'));
  const texts = new Map();
  const read = async file => {
    if (!texts.has(file)) texts.set(file, readFile(path.join(root, file), 'utf8').catch(() => null));
    return texts.get(file);
  };
  const failures = [];
  for (const file of sources) {
    const text = await read(file);
    for (const paragraph of Object.values(Object.groupBy(proseLines(text ?? ''), line => line.paragraph))) {
      for (const { line: lineNumber, target } of linkTargets(paragraph)) {
        if (!target || isExternal(target)) continue;
        const where = `${file}:${lineNumber}`;
        const hash = target.indexOf('#');
        const rawPath = hash === -1 ? target : target.slice(0, hash);
        let anchor = null;
        if (hash !== -1) {
          try {
            anchor = decodeURIComponent(target.slice(hash + 1));
          } catch {
            failures.push(`${where}: ${target} has a malformed percent escape in its fragment`);
            continue;
          }
        }
        let decodedPath;
        try {
          decodedPath = decodeURIComponent(rawPath.split('?')[0]);
        } catch {
          decodedPath = rawPath;
        }
        const resolved = decodedPath
          ? path.relative(root, decodedPath.startsWith('/') ? path.join(root, decodedPath) : path.resolve(root, path.dirname(file), decodedPath))
          : file;
        if (resolved.startsWith('..') || path.isAbsolute(resolved)) {
          failures.push(`${where}: ${target} points outside the repository`);
          continue;
        }
        const info = await stat(path.join(root, resolved)).catch(() => null);
        if (!info) {
          failures.push(`${where}: ${target} names a missing file`);
          continue;
        }
        if (anchor && info.isFile() && resolved.endsWith('.md') && !headingAnchors(await read(resolved) ?? '').has(anchor.toLowerCase())) {
          failures.push(`${where}: ${target} names a missing heading`);
        }
      }
    }
  }
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.slice(2).some(argument => argument !== '--check')) throw new Error('Usage: pnpm docs:generate [--check]');
    const check = process.argv.includes('--check');
    const changed = await generateDocs({ check });
    console.log(changed.length ? `Generated ${changed.join(', ')}.` : 'Generated documentation is current.');
    if (check) {
      const broken = await markdownLinkFailures();
      if (broken.length) throw new Error(`Broken markdown links:\n${broken.join('\n')}\nFix or remove each link.`);
      console.log('Markdown links resolve.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
