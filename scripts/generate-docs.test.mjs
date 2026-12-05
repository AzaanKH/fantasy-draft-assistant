import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { COMMANDS } from '../cli/src/commands.ts';
import { catalogMetadata, catalogRetentionMetadata, catalogDataClassification } from '../shared/src/catalog/manifest.ts';
import agentRules, { baselineRuleIds } from './agent-lint-rules.mjs';
import { documentationSections, generateDocs, generatedNotice, headingAnchors, markdownLinkFailures, renderGeneratedFile } from './generate-docs.mjs';

const projectRoot = path.resolve(import.meta.dirname, '..');
const temporaryRoots = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'draft-docs-'));
  temporaryRoots.push(root);
  for (const { file } of documentationSections()) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), await readFile(path.join(projectRoot, file), 'utf8'));
  }
  return root;
}

const generatedSection = marker => documentationSections().find(entry => entry.file === `docs/reference/${marker}.md`);

describe('documentation metadata ownership', () => {
  it('documents every command, catalog path, and agent rule from its owner', () => {
    const sections = documentationSections();
    const commands = sections.find(section => section.file.endsWith('/cli-commands.md')).content;
    for (const name of Object.keys(COMMANDS)) expect(commands).toContain(`draft ${name}`);
    const catalog = sections.find(section => section.file.endsWith('/data-catalog.md')).content;
    for (const entry of catalogMetadata()) expect(catalog).toContain(entry.path);
    const rules = sections.find(section => section.file.endsWith('/lint-rules.md')).content;
    for (const [name, rule] of Object.entries(agentRules.rules)) {
      expect(rules).toContain(`agent/${name}`);
      expect(rules).toContain(rule.meta.docs.description);
    }
    expect(rules).toContain('| `agent/no-closed-root-import` |');
    expect(rules.split('\n').find(line => line.includes('`agent/no-closed-root-import`'))).toMatch(/\| No allowance \|$/);
  });

  it('generates retention exceptions and prefixes from the classifier owner', () => {
    const section = generatedSection('data-catalog').content;
    const retention = catalogRetentionMetadata();
    for (const path of retention.trackedPaths) {
      expect(section).toContain(`| \`${path}\` | Exact path | tracked |`);
      expect(catalogDataClassification(path)).toBe('tracked');
    }
    for (const prefix of retention.privatePrefixes) {
      expect(section).toContain(`| \`${prefix}\` | Prefix | private |`);
      expect(catalogDataClassification(`${prefix}fixture.json`)).toBe('private');
    }
  });

  it.each([{ setting: 'off' }, { setting: 0 }, { setting: ['off'] }, { setting: [0] }])('omits disabled config scopes for %j', ({ setting }) => {
    const section = documentationSections({
      rules: { example: { meta: { docs: { description: 'Fixture rule.', hint: 'Fix the fixture at its owner.' } } } },
      config: [
        { files: ['disabled.ts'], rules: { 'agent/example': setting } },
        { files: ['enabled.ts'], rules: { 'agent/example': 'error' } },
      ],
    }).find(section => section.file.endsWith('/lint-rules.md')).content;
    expect(section).toContain('`enabled.ts`');
    expect(section).not.toContain('`disabled.ts`');
  });

  it.each([{ setting: 'off' }, { setting: 0 }, { setting: ['off'] }, { setting: [0] }])('rejects rules without enabled config scopes for %j', ({ setting }) => {
    expect(() => documentationSections({
      rules: { example: { meta: { docs: { description: 'Fixture rule.', hint: 'Fix the fixture at its owner.' } } } },
      config: [{ files: ['disabled.ts'], rules: { 'agent/example': setting } }],
    })).toThrow('agent/example has no enabled config block');
  });

  it('requires documentation on new rules, commands, and catalog entries', () => {
    expect(() => documentationSections({ rules: { missing: { meta: {} } } })).toThrow('agent/missing needs meta.docs.description');
    expect(() => documentationSections({ rules: { missing: { meta: { docs: { description: 'Missing fix hint.' } } } } })).toThrow('needs meta.docs.hint');
    expect(() => documentationSections({ commands: { missing: { help: 'missing', examples: [] } } })).toThrow('Command missing needs help');
    expect(() => documentationSections({ catalog: [{ path: 'data/missing.json' }] })).toThrow('Catalog entry data/missing.json needs');
    const [entry] = catalogMetadata();
    expect(() => documentationSections({ catalog: [entry, entry] })).toThrow('unique path');
  });

  it('derives baseline allowances from the wrapper IDs', () => {
    const section = documentationSections({ baselineIds: [...baselineRuleIds, 'agent/no-domain-clock'] })
      .find(section => section.file.endsWith('/lint-rules.md'));
    expect(section.content.split('\n').find(line => line.startsWith('| `agent/no-domain-clock` |'))).toMatch(/\| Occurrences in eslint-baseline\.json \|$/);
  });
});

describe('whole generated reference files', () => {
  it('writes one generated file per section under docs/reference with the notice first', () => {
    const files = documentationSections().map(entry => entry.file);
    expect(files).toEqual(['cli-commands', 'data-catalog', 'repository-policy', 'lint-rules'].map(name => `docs/reference/${name}.md`));
    for (const entry of documentationSections()) expect(renderGeneratedFile(entry).split('\n')[0]).toBe(generatedNotice);
  });

  it('keeps the agent rule table and the eslint scopes together in lint-rules.md', () => {
    const content = generatedSection('lint-rules').content;
    expect(content).toContain('| `agent/no-bare-fetch` |');
    expect(content).toMatch(/- `agent\/no-bare-fetch` applies to /);
  });

  it('fails a hand edit without writing, then regenerates the whole file', async () => {
    const root = await fixture();
    const target = path.join(root, 'docs/reference/cli-commands.md');
    const original = await readFile(target, 'utf8');
    const edited = original.replace('Check readiness', 'Hand edit');
    await writeFile(target, edited);
    await expect(generateDocs({ root, check: true })).rejects.toThrow('Generated documentation drift in docs/reference/cli-commands.md. Run pnpm docs:generate');
    expect(await readFile(target, 'utf8')).toBe(edited);
    expect(await generateDocs({ root })).toEqual(['docs/reference/cli-commands.md']);
    expect(await readFile(target, 'utf8')).toBe(original);
    expect(await generateDocs({ root, check: true })).toEqual([]);
  });

  it('fails the check when a generated file is missing and recreates it on generate', async () => {
    const root = await fixture();
    const target = path.join(root, 'docs/reference/lint-rules.md');
    const original = await readFile(target, 'utf8');
    await rm(target);
    await expect(generateDocs({ root, check: true })).rejects.toThrow('docs/reference/lint-rules.md (missing)');
    expect(await generateDocs({ root })).toEqual(['docs/reference/lint-rules.md']);
    expect(await readFile(target, 'utf8')).toBe(original);
  });

  it('checks that the committed reference files are current', async () => {
    expect(await generateDocs({ check: true })).toEqual([]);
  });
});

describe('markdown link check', () => {
  async function tree(files) {
    const root = await mkdtemp(path.join(tmpdir(), 'draft-links-'));
    temporaryRoots.push(root);
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content);
    }
    return root;
  }

  it('slugs headings the way GitHub does, numbering duplicates', () => {
    const anchors = headingAnchors([
      '# Draft Prep: `pnpm draft` (Week 1)',
      '## Draft Prep: `pnpm draft` (Week 1)',
      '### [Linked](x.md) *heading* — 2026_11',
      'Setext heading',
      '---',
      '```',
      '# not a heading',
      '```',
      '<a id="custom-anchor"></a>',
    ].join('\n'));
    expect([...anchors]).toEqual(['draft-prep-pnpm-draft-week-1', 'draft-prep-pnpm-draft-week-1-1', 'linked-heading--2026_11', 'setext-heading', 'custom-anchor']);
  });

  it('leaves inline HTML tags out of heading slugs', async () => {
    expect([...headingAnchors('# Install <em>and run</em>\n')]).toEqual(['install-and-run']);
    const root = await tree({ 'README.md': '# Install <em>and run</em>\n\n[run](#install-and-run)\n' });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual([]);
  });

  it('ignores anchors inside HTML comments', async () => {
    expect([...headingAnchors('<!-- <a id="old-block"></a> -->\n\nText <!-- <a name="old-inline"></a> --> here\n\n<a id="live"></a>\n')])
      .toEqual(['live']);
    const root = await tree({ 'README.md': '<!--\n<a id="retired"></a>\n-->\n\n[retired](#retired)\n' });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual(['README.md:5: #retired names a missing heading']);
  });

  it('accepts relative files, directories, images, anchors, and external links', async () => {
    const root = await tree({
      'README.md': [
        '# Top',
        '[guide](docs/guide.md#second-part) [self](#top) [dir](docs/) ![shot](docs/shot.png "title")',
        '[![badge](docs/shot.png)](docs/guide.md) [web](https://example.com/x.md) [mail](mailto:a@b.c)',
        '[spaced](<docs/a file.md>) [encoded](docs/a%20file.md)',
        '`[code](missing.md)`',
        '[ref]: docs/guide.md',
      ].join('\n'),
      'docs/guide.md': '# Guide\n\n## Second part\n',
      'docs/a file.md': 'text\n',
      'docs/shot.png': '',
    });
    expect(await markdownLinkFailures({ root, files: ['README.md', 'docs/guide.md'] })).toEqual([]);
  });

  it('names the file, line, and target of every broken link', async () => {
    const root = await tree({
      'docs/guide.md': [
        '# Guide',
        '',
        'See [gone](../gone.md) and ![missing](./missing.png).',
        '[bad heading](../README.md#nowhere) [bad self](#guide-1)',
        '```md',
        '[inside a fence](ignored.md)',
        '```',
        '[outside](../../outside.md)',
        '',
        '[ref]: ./also-gone.md',
      ].join('\n'),
      'README.md': '# Readme\n',
    });
    expect(await markdownLinkFailures({ root, files: ['docs/guide.md'] })).toEqual([
      'docs/guide.md:3: ../gone.md names a missing file',
      'docs/guide.md:3: ./missing.png names a missing file',
      'docs/guide.md:4: ../README.md#nowhere names a missing heading',
      'docs/guide.md:4: #guide-1 names a missing heading',
      'docs/guide.md:8: ../../outside.md points outside the repository',
      'docs/guide.md:10: ./also-gone.md names a missing file',
    ]);
  });

  it('ignores links in HTML comments and indented code blocks', async () => {
    const root = await tree({
      'README.md': [
        '# Top',
        '<!-- [commented](gone.md) -->',
        '<!--',
        '[multi-line comment](gone.md)',
        '-->',
        'Kept `<!--` literal [real](docs/guide.md).',
        '',
        '    [indented code](gone.md)',
        '',
        '- list item',
        '',
        '    [list continuation](docs/guide.md)',
        '',
        'Paragraph',
        '    [lazy continuation](docs/guide.md)',
      ].join('\n'),
      'docs/guide.md': '# Guide\n',
    });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual([]);
  });

  it('checks links split across lines and reports the line they start on', async () => {
    const root = await tree({
      'README.md': ['# Top', '', 'See [a link', 'that wraps](gone.md) and [another](', '  also-gone.md "title', 'continues") here.'].join('\n'),
    });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual([
      'README.md:3: gone.md names a missing file',
      'README.md:4: also-gone.md names a missing file',
    ]);
  });

  it('reports a malformed percent escape in a fragment and keeps checking', async () => {
    const root = await tree({
      'README.md': ['# Top', '[bad](#bad%zzescape)', '[gone](gone.md)'].join('\n'),
    });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual([
      'README.md:2: #bad%zzescape has a malformed percent escape in its fragment',
      'README.md:3: gone.md names a missing file',
    ]);
  });

  it('treats indented code right after an ATX heading as code', async () => {
    const root = await tree({ 'README.md': ['# Top', '    [indented code](gone.md)', '', '[real](gone-too.md)'].join('\n') });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual(['README.md:4: gone-too.md names a missing file']);
  });

  it('does not open an HTML comment at a <!-- inside a multiline code span', async () => {
    const root = await tree({ 'README.md': ['# Top', '', 'Text `code', 'still code <!--` then [real](gone.md).'].join('\n') });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual(['README.md:4: gone.md names a missing file']);
  });

  it('ends an unfinished link label at the end of its heading', async () => {
    const root = await tree({ 'README.md': ['# Heading [unfinished', 'paragraph](gone.md) and [self](#heading-unfinished)'].join('\n') });
    expect(await markdownLinkFailures({ root, files: ['README.md'] })).toEqual([]);
  });

  it('finds no broken links in the tracked markdown files', async () => {
    expect(await markdownLinkFailures()).toEqual([]);
  });
});
