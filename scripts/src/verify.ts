/**
 * `pnpm verify`: type checks, lint, tests and builds. Independent stages run at the same time instead of one after
 * another; the test run goes last and alone, because its timing checks need a quiet machine. Every stage always runs
 * and every failure is reported, so one run shows everything that needs fixing.
 */
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ProcessError, Processes, runNodeMain } from '@fantasy-draft/shared/node';
import { planStages, runStages, type Stage, type StageOutcome } from './verify-stages.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STAGE_TIMEOUT_MS = 15 * 60_000;
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

async function runStage(stage: Stage, signal: AbortSignal): Promise<StageOutcome> {
  const started = performance.now();
  const [command, ...args] = stage.command;
  try {
    const { stdout, stderr } = await Processes.run(command, args, {
      cwd: ROOT, env: process.env, signal, timeoutMs: STAGE_TIMEOUT_MS, output: 'capture', maxOutputBytes: 64 * 1024 * 1024,
      shell: process.platform === 'win32',
    });
    return { stage, ok: true, ms: performance.now() - started, output: stdout + stderr };
  } catch (error) {
    if (!(error instanceof ProcessError)) throw error;
    return { stage, ok: false, ms: performance.now() - started, output: `${error.result.stdout}${error.result.stderr}\n${error.message}` };
  }
}

await runNodeMain(async (signal) => {
  const started = performance.now();
  // Each lint and type-check process holds a whole TypeScript program, so leave cores and memory for everything else.
  const slots = Math.max(2, Math.min(5, availableParallelism() - 2));
  // CI runs pnpm test in parallel on its own runner. Local verify still runs every stage.
  const stages = process.argv.includes('--checks-only') ? planStages().filter(stage => stage.name !== 'tests') : planStages();
  const outcomes = await runStages(stages, slots, async (stage) => {
    const outcome = await runStage(stage, signal);
    console.log(`${outcome.ok ? 'pass' : 'FAIL'}  ${seconds(outcome.ms).padStart(6)}  ${stage.name}`);
    return outcome;
  });
  signal.throwIfAborted();
  const failed = outcomes.filter((outcome) => !outcome.ok);
  for (const { stage, output } of failed) console.error(`\n--- ${stage.name} (${stage.command.join(' ')}) ---\n${output.trim()}`);
  console.log(`\n${failed.length === 0 ? 'Verify passed' : `Verify failed: ${failed.map(({ stage }) => stage.name).join(', ')}`} in ${seconds(performance.now() - started)}.`);
  if (failed.length > 0) process.exitCode = 1;
});
