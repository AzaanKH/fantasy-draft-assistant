import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import agent from './agent-lint-rules.mjs';

const root = new URL('..', import.meta.url).pathname;
const eslint = new ESLint({ cwd: root });

async function restrictedImports(filePath, source) {
  const config = await eslint.calculateConfigForFile(filePath);
  return new Linter({ cwd: root }).verify(source, [{
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } }, globals: { require: 'readonly' } },
    plugins: { agent },
    rules: {
      'no-restricted-imports': config.rules['no-restricted-imports'] ?? 'off',
      'no-restricted-syntax': config.rules['no-restricted-syntax'] ?? 'off',
      'agent/no-banned-require': config.rules['agent/no-banned-require'] ?? 'off',
    },
  }], { filename: `${root}${filePath}` });
}

const uiFiles = ['web-app/src/components/probe.tsx', 'extension/src/sidepanel/probe.tsx', 'web-app/src/probe.test.tsx', 'extension/src/background/snapshot-request-ledger.ts'];

describe('animation library ban', () => {
  it.each([
    "import { motion } from 'motion/react';",
    "import { animate } from 'motion';",
    "import { motion } from 'framer-motion';",
    "import { useSpring } from 'react-spring';",
    "import { useSpring } from '@react-spring/web';",
    "import gsap from 'gsap';",
    "const { animate } = await import('motion');",
    "const { motion } = await import('motion/react');",
    "const gsap = await import(`gsap`);",
    "const spring = await import('@react-spring/web');",
    "const { motion } = require('framer-motion');",
    "const gsap = require(`gsap/all`);",
  ])('rejects %s in web-app and extension source', async source => {
    for (const file of uiFiles) {
      expect(await restrictedImports(file, source), file).toEqual([expect.objectContaining({
        ruleId: source.startsWith('import ') ? 'no-restricted-imports' : source.includes('require(') ? 'agent/no-banned-require' : 'no-restricted-syntax', severity: 2, message: expect.stringContaining('Use CSS transitions with the motion tokens'),
      })]);
    }
  });

  it('keeps the Effect ban in UI files that do not own Effect', async () => {
    const [message] = await restrictedImports('web-app/src/components/probe.tsx', "import { Effect } from 'effect';");
    expect(message).toEqual(expect.objectContaining({ ruleId: 'no-restricted-imports', message: expect.stringContaining('Decode at the boundary') }));
    expect(await restrictedImports('extension/src/background/snapshot-request-ledger.ts', "import { Effect } from 'effect';")).toEqual([]);
  });

  it('keeps the Effect require ban beside the animation require ban', async () => {
    const [effect] = await restrictedImports('web-app/src/components/probe.tsx', "const { Effect } = require('effect');");
    expect(effect).toEqual(expect.objectContaining({ ruleId: 'agent/no-banned-require', message: expect.stringContaining('Decode at the boundary') }));
    expect(await restrictedImports('web-app/src/components/probe.tsx', "function load(require) { return require('effect'); }")).toEqual([]);
  });

  it('keeps the dynamic Effect ban and draft-order rules beside the dynamic animation ban', async () => {
    const [effect] = await restrictedImports('web-app/src/components/probe.tsx', "const { Effect } = await import('effect');");
    expect(effect).toEqual(expect.objectContaining({ ruleId: 'no-restricted-syntax', message: expect.stringContaining('Decode at the boundary') }));
    const [order] = await restrictedImports('web-app/src/components/probe.tsx', "const pick = (draftType = 'snake') => draftType;");
    expect(order).toEqual(expect.objectContaining({ ruleId: 'no-restricted-syntax', message: expect.stringContaining('No default draft type') }));
    expect(await restrictedImports('extension/src/background/snapshot-request-ledger.ts', "const { Effect } = await import('effect');")).toEqual([]);
  });

  it.each([
    "import { cn } from '@/lib/utils';",
    "import { usePrefersReducedMotion } from '@/components/motion';",
    "import { durations } from './motion';",
    "import { motionTokens } from 'motion-tokens';",
    "const helpers = await import('@/components/motion');",
    "const tokens = require('motion-tokens');",
    "function load(require) { return require('motion'); }",
    "const require = (name) => name; require('framer-motion');",
    "loader.require('gsap');",
  ])('allows the local CSS motion helpers and non-global require: %s', async source => {
    expect(await restrictedImports('web-app/src/components/probe.tsx', source)).toEqual([]);
  });
});
