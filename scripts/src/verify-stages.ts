export interface Stage {
  readonly name: string;
  readonly command: readonly [string, ...string[]];
  /** Stages that must pass first. When one fails, this stage is reported as failed without running. */
  readonly after?: readonly string[];
  /** Runs with no other stage beside it, after all the others. */
  readonly alone?: boolean;
}

export interface StageOutcome {
  readonly stage: Stage;
  readonly ok: boolean;
  readonly ms: number;
  readonly output: string;
}

/** Slowest first, so the long web-app lint never starts last. verify-stages.test.ts checks that none is missing. */
const WORKSPACES = ['web-app', 'scripts', 'shared', 'server', 'extension', 'cli'];

/** Every stage of the gate, in start order. */
export function planStages(): readonly Stage[] {
  const each = (gate: 'lint' | 'typecheck'): Stage[] =>
    WORKSPACES.map((directory) => ({ name: `${gate} ${directory}`, command: ['pnpm', '--filter', `./${directory}`, gate] }));
  const builtFromShared = WORKSPACES.filter((directory) => directory !== 'shared').map((directory): Stage => ({
    name: `build ${directory}`,
    // web-app's build script type-checks first, which `typecheck web-app` already covers here.
    command: directory === 'web-app' ? ['pnpm', '--filter', './web-app', 'exec', 'vite', 'build'] : ['pnpm', '--filter', `./${directory}`, 'build'],
    after: ['build shared'],
  }));
  return [
    { name: 'build shared', command: ['pnpm', '--filter', './shared', 'build'] },
    ...each('lint'),
    ...each('typecheck'),
    ...builtFromShared,
    { name: 'built package contracts', command: ['pnpm', 'test:contracts'], after: ['build shared'] },
    { name: 'local data', command: ['pnpm', 'check:local-data'] },
    { name: 'docs', command: ['pnpm', 'docs:check'] },
    { name: 'tracked leaks', command: ['pnpm', 'check:tracked-leaks'] },
    { name: 'tracked data', command: ['pnpm', 'check:tracked-data'] },
    { name: 'workspace gates', command: ['node', 'scripts/check-workspace-gates.mjs'] },
    { name: 'design tokens', command: ['pnpm', 'tokens:check'] },
    { name: 'tests', command: ['pnpm', 'test'], alone: true },
  ];
}

/** Runs up to `slots` stages at once in list order. A failed stage stops only the stages that need its result. */
export async function runStages(
  stages: readonly Stage[], slots: number, run: (stage: Stage) => Promise<StageOutcome>,
): Promise<readonly StageOutcome[]> {
  const finished = new Map<string, Promise<StageOutcome>>();
  const waiting: (() => void)[] = [];
  let free = slots;
  const start = (stage: Stage): Promise<StageOutcome> => (async () => {
    const needed = await Promise.all((stage.after ?? []).map((name) => {
      const earlier = finished.get(name);
      if (!earlier) throw new Error(`Stage ${stage.name} must be listed after ${name}.`);
      return earlier;
    }));
    const broken = needed.filter((outcome) => !outcome.ok).map((outcome) => outcome.stage.name);
    if (broken.length > 0) return { stage, ok: false, ms: 0, output: `Not run: ${broken.join(', ')} failed.` };
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => { waiting.push(resolve); });
    try {
      return await run(stage);
    } finally {
      const nextInLine = waiting.shift();
      if (nextInLine) nextInLine();
      else free += 1;
    }
  })();
  const together = stages.filter((stage) => stage.alone !== true);
  for (const stage of together) finished.set(stage.name, start(stage));
  const outcomes = [...await Promise.all(finished.values())];
  for (const stage of stages) if (stage.alone === true) outcomes.push(await run(stage));
  return outcomes;
}
