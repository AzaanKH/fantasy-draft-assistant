export const gateWorkspaces = [
  { directory: 'shared', globals: 'node', environment: 'node' },
  { directory: 'web-app', globals: 'browser', environment: 'node', testGlobals: true },
  { directory: 'server', globals: 'node', environment: 'node' },
  { directory: 'extension', globals: 'extension', environment: 'node' },
  { directory: 'scripts', globals: 'node', environment: 'node' },
  { directory: 'cli', globals: 'node', environment: 'node' },
];

/**
 * Workspaces whose tests run in VM contexts: every file still gets its own globals and module graph, but a worker
 * reuses compiled code instead of starting a process per file. `realProcess` lists the files that need Node's own
 * realm (child processes, Node error classes, crypto.subtle, a redefinable location) and stay in forked processes.
 */
export const vmTestWorkspaces = {
  scripts: {
    realProcess: [
      'no-node-in-browser-bundle.test.mjs',
      'src/recommendation-evaluation.test.ts',
      'src/refresh-fantasypros-snapshot.test.ts',
    ],
  },
  shared: { realProcess: ['src/node/**/*.test.ts'] },
  'web-app': {
    realProcess: [
      'src/workspace/activation-slow.test.tsx',
      'src/lib/mock-draft-calibration.test.ts',
      'src/workspace/activation-storage.test.ts',
      'src/workspace/import-snapshot.test.ts',
    ],
  },
};

export const testPolicy = { restoreMocks: true, unstubGlobals: true, unstubEnvs: true };
