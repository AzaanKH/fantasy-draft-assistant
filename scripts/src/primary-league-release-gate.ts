import { CATALOG, catalogPath } from '@fantasy-draft/shared/catalog';
import { Processes, ProcessError, runNodeMain } from '@fantasy-draft/shared/node';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Schema } from 'effect';
import {
  decodeOperationalEvidence, decodeReadinessEvidence, decodeRealProviderRehearsalPass, decodeRehearsalEvidence,
  isRealProviderRehearsalExerciseRecord, realProviderRehearsalExercises,
} from './script-file-schemas.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const RELEASE_REPORT_PATH = join(REPO_ROOT, catalogPath(CATALOG.releaseReport));
const READINESS_REPORT_PATH = join(REPO_ROOT, catalogPath(CATALOG.readinessReport));
const REHEARSAL_REPORT_PATH = join(REPO_ROOT, catalogPath(CATALOG.deterministicRehearsal));
const OPERATION_PATH = join(REPO_ROOT, catalogPath(CATALOG.rehearsal));

type ReleaseCheckKey =
  | 'build'
  | 'type-check'
  | 'lint'
  | 'unit'
  | 'integration'
  | 'data-quality'
  | 'product-rehearsal';

interface CommandSpec {
  readonly executable: string;
  readonly args: readonly string[];
}

interface ReleaseCheckDefinition {
  readonly key: ReleaseCheckKey;
  readonly label: string;
  readonly commands: readonly CommandSpec[];
}

interface CommandOutcome {
  readonly command: string;
  readonly status: 'passed' | 'failed';
  readonly exitCode: number | null;
  readonly durationMs: number;
}

export interface ReleaseCheckOutcome {
  readonly key: ReleaseCheckKey;
  readonly label: string;
  readonly status: 'passed' | 'failed';
  readonly commands: readonly CommandOutcome[];
}

interface RehearsalEvidence {
  readonly status?: string;
  readonly configuration?: unknown;
  readonly transitions?: unknown;
  readonly reconciliation?: unknown;
  readonly completion?: unknown;
  readonly failures?: readonly unknown[];
}

interface OperationalEvidence {
  readonly season?: number;
  readonly provider?: string;
  readonly draftId?: string;
  readonly leagueId?: string;
  readonly recordedAt?: string;
  readonly scheduledStartAt?: string;
  readonly timezone?: string;
  readonly pickTimerSeconds?: number;
  readonly providerStatus?: string;
  readonly expectedConfiguration?: unknown;
  /** A recorded pass must satisfy decodeRealProviderRehearsalPass: every required exercise with its result and evidence. */
  readonly realProviderRehearsal?: unknown;
}

interface PrimaryLeagueReleaseGateReport {
  readonly generatedAt: string;
  readonly status: 'blocked' | 'feature-freeze';
  readonly outcomes: Readonly<Record<ReleaseCheckKey, ReleaseCheckOutcome>>;
  readonly operational: OperationalEvidence;
  readonly deterministicRehearsal: RehearsalEvidence;
  readonly productBlockingFailures: readonly unknown[];
  readonly releaseBlockingFailures: readonly {
    readonly key: ReleaseCheckKey;
    readonly label: string;
    readonly message: string;
  }[];
  readonly actionableWarnings: readonly unknown[];
  readonly optionalSignalDegradations: readonly unknown[];
  readonly featureFreeze: {
    readonly status: 'pending' | 'active';
    readonly allowedChanges: readonly string[];
    readonly message: string;
  };
}

export const RELEASE_CHECKS: readonly ReleaseCheckDefinition[] = [
  {
    key: 'build',
    label: 'Build',
    commands: [{ executable: 'pnpm', args: ['build'] }],
  },
  {
    key: 'type-check',
    label: 'Type-check',
    commands: [{ executable: 'pnpm', args: ['typecheck'] }],
  },
  {
    key: 'lint',
    label: 'Lint',
    commands: [{ executable: 'pnpm', args: ['lint'] }],
  },
  {
    key: 'unit',
    label: 'Unit tests',
    commands: [
      { executable: 'pnpm', args: ['--filter', 'extension', 'test'] },
      {
        executable: 'pnpm',
        args: [
          '--filter', 'web-app', 'test', '--',
          '--exclude', 'src/**/*.integration.test.ts',
          '--exclude', 'src/**/primary-league-rehearsal.test.ts',
        ],
      },
      {
        executable: 'pnpm',
        args: [
          '--filter', 'server', 'test', '--',
          '--exclude', 'src/sync-engine.test.ts',
          '--exclude', 'src/sync-server.test.ts',
        ],
      },
      { executable: 'pnpm', args: ['--filter', 'scripts', 'test'] },
    ],
  },
  {
    key: 'integration',
    label: 'Integration tests',
    commands: [
      {
        executable: 'pnpm',
        args: [
          '--filter', 'web-app', 'test', '--',
          'src/features/draft-room/draft-workspace-decision.integration.test.ts',
        ],
      },
      {
        executable: 'pnpm',
        args: [
          '--filter', 'server', 'test', '--',
          'src/sync-engine.test.ts',
          'src/sync-server.test.ts',
        ],
      },
    ],
  },
  {
    key: 'data-quality',
    label: 'Data quality',
    commands: [
      { executable: 'pnpm', args: ['data:check:strict'] },
      { executable: 'pnpm', args: ['draft:readiness'] },
    ],
  },
  {
    key: 'product-rehearsal',
    label: 'Product rehearsal',
    commands: [
      { executable: 'pnpm', args: ['--filter', 'web-app', 'rehearse:primary-league'] },
    ],
  },
];

function commandLabel(spec: CommandSpec): string {
  return [spec.executable, ...spec.args].join(' ');
}

export async function runReleaseCommand(spec: CommandSpec, signal: AbortSignal, timeoutMs: number = 30 * 60_000): Promise<CommandOutcome> {
  const startedAt = Date.now();
  let exitCode: number | null;
  let passed = false;
  try {
    exitCode = (await Processes.run(spec.executable, spec.args, {
      cwd: REPO_ROOT, env: process.env, output: 'inherit', stdin: 'inherit', timeoutMs, signal,
    })).exitCode;
    passed = true;
  } catch (error) {
    if (signal.aborted) throw error;
    if (!(error instanceof ProcessError)) throw error;
    exitCode = error.exitCode;
  }
  return {
    command: commandLabel(spec),
    status: passed ? 'passed' : 'failed',
    exitCode,
    durationMs: Date.now() - startedAt,
  };
}

async function runCheck(
  definition: ReleaseCheckDefinition, signal: AbortSignal
): Promise<ReleaseCheckOutcome> {
  console.log(`\n${definition.label}`);
  const commands: CommandOutcome[] = [];
  for (const command of definition.commands) {
    console.log(`$ ${commandLabel(command)}`);
    commands.push(await runReleaseCommand(command, signal));
  }
  return {
    key: definition.key,
    label: definition.label,
    status: commands.every((command) => command.status === 'passed')
      ? 'passed'
      : 'failed',
    commands,
  };
}

async function readJson<A>(path: string, decode: (value: unknown) => A): Promise<A | null> {
  try {
    return decode(JSON.parse(await readFile(path, 'utf8')));
  } catch {
    return null;
  }
}

function unavailableOutcome(
  key: ReleaseCheckKey,
  label: string
): ReleaseCheckOutcome {
  return {
    key,
    label,
    status: 'failed',
    commands: [],
  };
}

const isReadinessEvidence = Schema.is(Schema.Struct({
  productBlockingFailures: Schema.Array(Schema.Unknown),
  actionableWarnings: Schema.optional(Schema.Array(Schema.Unknown)),
  optionalSignalDegradations: Schema.optional(Schema.Array(Schema.Unknown)),
}));

/** Why the recorded real-provider rehearsal does not count as a pass; empty when it does. */
export function realProviderRehearsalProblems(record: unknown, now: number): string[] {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    return ['no realProviderRehearsal is recorded in data/primary-league-rehearsal.json'];
  }
  const fields = record as Record<string, unknown>;
  const exercises = typeof fields.exercises === 'object' && fields.exercises !== null
    ? fields.exercises as Record<string, unknown> : {};
  const missing = realProviderRehearsalExercises.filter(key => !isRealProviderRehearsalExerciseRecord(exercises[key]));
  const failed = realProviderRehearsalExercises.filter(key => {
    const exercise = exercises[key];
    return isRealProviderRehearsalExerciseRecord(exercise) && exercise.result === 'failed';
  });
  const problems: string[] = [];
  if (missing.length) problems.push(`missing exercises with a result and evidence: ${missing.join(', ')}`);
  if (failed.length) problems.push(`failed exercises: ${failed.join(', ')}`);
  if (fields.status !== 'passed') problems.push(`status is ${JSON.stringify(fields.status ?? null)}, not "passed"`);
  const completionTime = typeof fields.completedAt === 'string' ? Date.parse(fields.completedAt) : Number.NaN;
  if (!Number.isFinite(completionTime) || completionTime > now) problems.push('completedAt is not a valid time that has passed');
  if (problems.length) return problems;
  try {
    decodeRealProviderRehearsalPass(record);
  } catch (error) {
    problems.push(`the record does not match the rehearsal contract: ${error instanceof Error ? error.message : String(error)}`);
  }
  return problems;
}

export function buildPrimaryLeagueReleaseGateReport(input: {
  readonly now: number;
  readonly outcomes: readonly ReleaseCheckOutcome[];
  readonly readiness: unknown;
  readonly rehearsal: RehearsalEvidence | null;
  readonly operational: OperationalEvidence | null;
}): PrimaryLeagueReleaseGateReport {
  const outcomes = Object.fromEntries(
    RELEASE_CHECKS.map((definition) => [
      definition.key,
      input.outcomes.find((outcome) => outcome.key === definition.key) ??
        unavailableOutcome(definition.key, definition.label),
    ])
  ) as Record<ReleaseCheckKey, ReleaseCheckOutcome>;
  const rehearsalProblems = realProviderRehearsalProblems(input.operational?.realProviderRehearsal, input.now);
  const readiness = isReadinessEvidence(input.readiness) ? input.readiness : null;
  const productBlockingFailures = [
    ...(readiness?.productBlockingFailures ?? [{
      key: 'draft-readiness-report',
      label: 'Draft Readiness report',
      message: 'Draft Readiness evidence is missing or invalid. Run pnpm draft:readiness before activating feature freeze.',
    }]),
    ...(input.rehearsal?.status === 'passed'
      ? []
      : [{
          key: 'deterministic-product-rehearsal',
          label: 'Deterministic product rehearsal',
          message: 'The complete deterministic Primary League rehearsal has not passed.',
        }]),
    ...(rehearsalProblems.length === 0
      ? []
      : [{
          key: 'real-provider-rehearsal',
          label: 'Real-provider rehearsal',
          message: `The real-provider Sleeper rehearsal has not completed successfully: ${rehearsalProblems.join('; ')}.`,
        }]),
  ];
  const releaseBlockingFailures = Object.values(outcomes)
    .filter((outcome) => outcome.status === 'failed')
    .map((outcome) => ({
      key: outcome.key,
      label: outcome.label,
      message: `${outcome.label} did not pass every recorded command.`,
    }));
  const canFreeze =
    productBlockingFailures.length === 0 &&
    releaseBlockingFailures.length === 0;
  const allowedChanges = [
    'data refreshes',
    'rehearsal fixes',
    'defects that threaten Draft Readiness',
  ];

  return {
    generatedAt: new Date(input.now).toISOString(),
    status: canFreeze ? 'feature-freeze' : 'blocked',
    outcomes,
    operational: input.operational ?? {},
    deterministicRehearsal: input.rehearsal ?? {},
    productBlockingFailures,
    releaseBlockingFailures,
    actionableWarnings: readiness?.actionableWarnings ?? [],
    optionalSignalDegradations:
      readiness?.optionalSignalDegradations ?? [],
    featureFreeze: {
      status: canFreeze ? 'active' : 'pending',
      allowedChanges,
      message: canFreeze
        ? `Feature freeze is active. Only ${allowedChanges.join(', ')} are allowed.`
        : 'Feature freeze remains pending until every release check and the real-provider rehearsal pass.',
    },
  };
}

async function main(signal: AbortSignal): Promise<void> {
  const outcomes: ReleaseCheckOutcome[] = [];
  for (const definition of RELEASE_CHECKS) {
    outcomes.push(await runCheck(definition, signal));
  }
  const [readiness, rehearsal, operational] = await Promise.all([
    readJson(READINESS_REPORT_PATH, decodeReadinessEvidence),
    readJson(REHEARSAL_REPORT_PATH, decodeRehearsalEvidence),
    readJson(OPERATION_PATH, decodeOperationalEvidence),
  ]);
  const report = buildPrimaryLeagueReleaseGateReport({
    now: Date.now(),
    outcomes,
    readiness,
    rehearsal,
    operational,
  });
  await writeFile(
    RELEASE_REPORT_PATH,
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8'
  );
  console.log(`\nPrimary League release gate: ${report.status}`);
  console.log(`Report: ${RELEASE_REPORT_PATH}`);
  if (report.status !== 'feature-freeze') process.exitCode = 1;
}

const isDirectRun = process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  await runNodeMain(main);
}
