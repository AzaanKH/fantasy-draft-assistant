import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { gateWorkspaces, testPolicy, vmTestWorkspaces } from './gate-workspaces.js';
import { sourceCondition } from './source-condition.js';
import { localDevPorts } from './shared/src/local-dev.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
// Vitest hands these conditions to Node as well. With `module`, a VM context's require() picks tslib's ES build
// (Radix reaches it through react-remove-scroll) and fails to parse it.
const nodeConditions = {
  ssr: { resolve: { conditions: sourceCondition.ssr.resolve.conditions.filter(condition => condition !== 'module') } },
};
const contractTest = 'src/shared-package-contract.test.ts';

export default defineConfig({
  root,
  test: {
    ...testPolicy,
    projects: [
      ...gateWorkspaces.flatMap(({ directory, environment, testGlobals = false }) => {
        const include = ['src/**/*.test.{ts,tsx}', ...(directory === 'scripts' ? ['*.test.mjs'] : [])];
        const project = (name, test, overrides = {}) => ({
          root: `${root}${directory}`,
          ...sourceCondition,
          define: { __DRAFT_LOCAL_PORTS__: JSON.stringify(localDevPorts()) },
          resolve: {
            ...sourceCondition.resolve,
            alias: directory === 'web-app'
              ? { '@': `${root}web-app/src` } : {},
          },
          test: {
            ...testPolicy,
            name,
            environment,
            globals: testGlobals,
            setupFiles: directory === 'web-app' ? ['src/test-setup.ts'] : [],
            ...test,
          },
          ...overrides,
        });
        const vm = vmTestWorkspaces[directory];
        if (!vm) return [project(directory, { include, exclude: [contractTest] })];
        return [
          project(directory, {
            include, exclude: [contractTest, ...vm.realProcess],
            pool: 'vmThreads',
          }, nodeConditions),
          ...(vm.realProcess.length ? [project(`${directory}-process`, { include: vm.realProcess })] : []),
        ];
      }),
      {
        root: `${root}scripts`,
        test: {
          ...testPolicy,
          name: 'scripts-contract',
          environment: 'node',
          include: [contractTest],
        },
      },
    ],
  },
});
