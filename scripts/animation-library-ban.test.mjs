import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const root = new URL('..', import.meta.url).pathname;
const eslint = new ESLint({ cwd: root });

async function restrictedImports(filePath, source) {
  const config = await eslint.calculateConfigForFile(filePath);
  return new Linter({ cwd: root }).verify(source, [{
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-restricted-imports': config.rules['no-restricted-imports'] ?? 'off' },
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
  ])('rejects %s in web-app and extension source', async source => {
    for (const file of uiFiles) {
      expect(await restrictedImports(file, source), file).toEqual([expect.objectContaining({
        ruleId: 'no-restricted-imports', severity: 2, message: expect.stringContaining('Use CSS transitions with the motion tokens'),
      })]);
    }
  });

  it('keeps the Effect ban in UI files that do not own Effect', async () => {
    const [message] = await restrictedImports('web-app/src/components/probe.tsx', "import { Effect } from 'effect';");
    expect(message).toEqual(expect.objectContaining({ ruleId: 'no-restricted-imports', message: expect.stringContaining('Decode at the boundary') }));
    expect(await restrictedImports('extension/src/background/snapshot-request-ledger.ts', "import { Effect } from 'effect';")).toEqual([]);
  });

  it.each([
    "import { cn } from '@/lib/utils';",
    "import { usePrefersReducedMotion } from '@/components/motion';",
    "import { durations } from './motion';",
    "import { motionTokens } from 'motion-tokens';",
  ])('allows the local CSS motion helpers: %s', async source => {
    expect(await restrictedImports('web-app/src/components/probe.tsx', source)).toEqual([]);
  });
});
