import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import agent from './agent-lint-rules.mjs';
import { cssParser } from './decoration-lint-rules.mjs';

const root = new URL('..', import.meta.url).pathname;
const eslint = new ESLint({ cwd: root });
const rules = { 'agent/clock-color-scope': 'error' };

function tsx(source, file = 'web-app/src/features/assistant/probe.tsx') {
  return new Linter({ cwd: root }).verify(source, [{
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { agent }, rules,
  }], { filename: `${root}${file}` }).map(({ messageId }) => messageId);
}

function css(source) {
  return new Linter({ cwd: root }).verify(source, [{
    files: ['**/*.css'], languageOptions: { parser: cssParser }, plugins: { agent }, rules,
  }], { filename: `${root}web-app/src/probe.css` }).map(({ messageId }) => messageId);
}

describe('clock colour scope', () => {
  it.each([
    // The regressions this guards: warnings drawn in the on-the-clock yellow.
    '.rec-alert { color: var(--color-on-clock); }',
    '.status-chip[data-tone=warn] { --chip-color: var(--color-on-clock); }',
    '.rec-tier-meta[data-depleted] { background: color-mix(in srgb, var(--board-on-clock) 14%, transparent); }',
    '.verdict { color: #FDE047; }',
    '.verdict { background: rgb(253 224 71 / 0.14); }',
    '@media (min-width: 900px) { .rec-pool-cut { color: var(--color-on-clock); } }',
  ])('rejects the clock yellow outside on-the-clock selectors: %s', (source) => {
    expect(css(source)).toEqual(['clock']);
  });

  it.each([
    '.board-slot.is-on-clock { background: var(--board-on-clock); }',
    '.rec-pick[data-clock] { background: var(--color-on-clock); }',
    '.draft-turn-banner[data-state=on-clock]::after { box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-on-clock) 60%, transparent); }',
    '.board-team-header.is-active-team .board-team-name { color: var(--board-on-clock); }',
    '.board-round.is-active-round { color: var(--board-on-clock); }',
    '.draft-board { --board-on-clock: var(--color-on-clock); }',
    '@theme { --color-on-clock: #FDE047; }',
    '/* .rec-alert { color: #FDE047; } */ .rec-alert { color: var(--color-warning); }',
  ])('accepts the clock yellow on the clock and in its token aliases: %s', (source) => {
    expect(css(source)).toEqual([]);
  });

  it.each([
    '.board-slot.is-on-clock { background: var(--night-warning); }',
    '.rec-pick[data-clock] { background: var(--color-warning); }',
  ])('rejects the warning colour on an on-the-clock element: %s', (source) => {
    expect(css(source)).toEqual(['warning']);
  });

  it.each([
    '<span className="bg-on-clock text-[color:var(--night-ink)]">1.04</span>;',
    '<span className="hover:text-on-clock/80">Take now</span>;',
    '<span className="text-[color:var(--color-on-clock)]">Out</span>;',
    '<span className="bg-[#fde047]">Tier ends</span>;',
  ])('rejects the clock yellow in class strings outside on-the-clock components: %s', (source) => {
    expect(tsx(source)).toEqual(['clock']);
  });

  it('accepts the clock state name and the warning colour in class strings', () => {
    expect(tsx("<span className={cn('is-on-clock', 'text-warning')} data-state=\"on-clock\">Take now</span>;")).toEqual([]);
  });

  it('accepts the clock yellow in an on-the-clock component', () => {
    expect(tsx('<span className="bg-on-clock">1.04</span>;', 'web-app/src/features/draft-room/DraftTurnBanner.tsx')).toEqual([]);
  });

  it.each(['web-app/src/components/probe.tsx', 'web-app/src/probe.css', 'extension/src/sidepanel/probe.css'])('applies to UI source %s', async (filePath) => {
    const config = await eslint.calculateConfigForFile(filePath);
    expect(config.rules['agent/clock-color-scope']).toEqual([2]);
  });
});
