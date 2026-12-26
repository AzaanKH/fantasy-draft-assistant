import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import agent from './agent-lint-rules.mjs';
import { cssParser } from './decoration-lint-rules.mjs';

const root = new URL('..', import.meta.url).pathname;
const eslint = new ESLint({ cwd: root });
const rules = { 'agent/no-px-type': 'error' };

function css(source) {
  return new Linter({ cwd: root }).verify(source, [{
    files: ['**/*.css'], languageOptions: { parser: cssParser }, plugins: { agent }, rules,
  }], { filename: `${root}web-app/src/probe.css` }).map(({ ruleId }) => ruleId);
}

function tsx(source) {
  return new Linter({ cwd: root }).verify(source, [{
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { agent }, rules,
  }], { filename: `${root}web-app/src/probe.tsx` }).map(({ ruleId }) => ruleId);
}

describe('px type lint', () => {
  it.each([
    '.name { font-size: 32px; }',
    '.name { font-size: clamp(26px, 9vw, 34px); }',
    '.row { line-height: 18px; }',
    '.kbd { font: 600 11px/1 var(--font-sans); }',
    ':root { --text-2xs: 11px; }',
    '@theme { --text-2xs--line-height: 14px; }',
    '.name { FONT-SIZE: 1.5PX; }',
  ])('rejects CSS px type: %s', (source) => {
    expect(css(source)).toEqual(['agent/no-px-type']);
  });

  it.each([
    '.name { font-size: var(--text-display-hero); }',
    '.name { font-size: 0.8125rem; line-height: calc(20 / 14); }',
    '.name { font-size: clamp(1rem, 0.5rem + 5vw, 1.5rem); line-height: 1; }',
    '.kbd { font: 600 var(--text-2xs)/1 var(--font-sans); }',
    '.panel { padding: 12px; border: 1px solid var(--color-border); letter-spacing: .5px; }',
    '.cell { --gap-text: 4px; }',
    '/* font-size: 32px; */ .name { font-size: 1rem; }',
  ])('accepts rem, ratios and tokens in CSS: %s', (source) => {
    expect(css(source)).toEqual([]);
  });

  it.each([
    '<span className="text-[13px]">QB</span>;',
    '<span className="leading-[18px] text-sm">QB</span>;',
    "<span className={cn('sm:text-[length:22px]', active && 'font-bold')}>QB</span>;",
    '<span className="data-[state=open]:text-[13px]">QB</span>;',
    '<span className="[&>span]:text-[13px]">QB</span>;',
    '<span className="min-[400px]:leading-[18px]">QB</span>;',
    '<span className="text-[calc(1rem_+_2px)]">QB</span>;',
    '<span className="text-sm/[18px]">QB</span>;',
    '<span className="md:hover:!text-[13px] lg:text-[13px]!">QB</span>;',
    '<span className={`${base} group-data-[open]:leading-[1.5px]`}>QB</span>;',
    '<span className="text-[13px]/6">QB</span>;',
    '<span className="text-[13px]/tight">QB</span>;',
    '<span className="sm:text-[13px]/(--leading-row)">QB</span>;',
    '<span className="text-[0.8125rem]/[18px]">QB</span>;',
  ])('rejects Tailwind px type: %s', (source) => {
    expect(tsx(source)).toEqual(['agent/no-px-type']);
  });

  it.each([
    '<span className="text-xs leading-none">QB</span>;',
    '<span className="text-[0.8125rem] text-[var(--color-primary)] w-[13px]">QB</span>;',
    '<span className="min-[400px]:text-sm max-[13px]:leading-none">QB</span>;',
    '<span className="data-[size=13px]:text-xs [&>span]:w-[13px] [&_svg]:size-[13px]">QB</span>;',
    '<span className="text-[calc(1rem_+_2vw)] leading-[calc(20/14)] text-sm/[1.25rem] text-sm/6">QB</span>;',
    '<span className="text-[0.8125rem]/6 text-[0.8125rem]/tight text-xs/(--leading-row) text-[length:var(--text-xs)]/5">QB</span>;',
    '<span className="text-[#13a] text-[length:var(--text-xs)] text-(length:--text-xs) context-[13px]">QB</span>;',
  ])('accepts Tailwind scale and rem type: %s', (source) => {
    expect(tsx(source)).toEqual([]);
  });

  it.each([
    'web-app/src/components/probe.tsx', 'web-app/src/probe.css', 'extension/src/sidepanel/probe.css', 'extension/src/probe.ts',
  ])('applies to UI source %s', async (filePath) => {
    const config = await eslint.calculateConfigForFile(filePath);
    expect(config.rules['agent/no-px-type']).toEqual([2]);
  });
});
