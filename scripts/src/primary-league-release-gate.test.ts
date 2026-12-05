import { describe, expect, it } from 'vitest';
import { decodeRealProviderRehearsalPass, realProviderRehearsalExercises } from './script-file-schemas.js';
import {
  RELEASE_CHECKS,
  buildPrimaryLeagueReleaseGateReport, realProviderRehearsalProblems, runReleaseCommand,
  type ReleaseCheckOutcome,
} from './primary-league-release-gate.js';

function passingOutcomes(): ReleaseCheckOutcome[] {
  return RELEASE_CHECKS.map((check) => ({
    key: check.key,
    label: check.label,
    status: 'passed',
    commands: [{
      command: 'fixture',
      status: 'passed',
      exitCode: 0,
      durationMs: 1,
    }],
  }));
}

/** A recorded connected rehearsal with every required exercise passed. */
function recordedPass(completedAt: unknown = '2026-09-05T19:45:00.000Z', omit: readonly string[] = []) {
  return {
    status: 'passed',
    completedAt,
    entryPoints: ['web app draft room'],
    exercises: Object.fromEntries(realProviderRehearsalExercises
      .filter(key => !omit.includes(key))
      .map(key => [key, { result: 'passed', evidence: `Observed ${key}.` }])),
  };
}

describe('Primary League release gate report', () => {
  it('activates feature freeze only after every check and live rehearsal pass', () => {
    const report = buildPrimaryLeagueReleaseGateReport({
      now: Date.parse('2026-09-05T20:00:00.000Z'),
      outcomes: passingOutcomes(),
      readiness: {
        productBlockingFailures: [],
        actionableWarnings: [{ label: 'Review timing data' }],
        optionalSignalDegradations: [{ label: 'Sportsbook context' }],
      },
      rehearsal: { status: 'passed', failures: [] },
      operational: {
        draftId: 'primary-draft',
        scheduledStartAt: '2026-09-05T18:00:40.000Z',
        realProviderRehearsal: recordedPass(),
      },
    });

    expect(report.status).toBe('feature-freeze');
    expect(report.featureFreeze.status).toBe('active');
    expect(report.productBlockingFailures).toEqual([]);
    expect(report.releaseBlockingFailures).toEqual([]);
    expect(report.actionableWarnings).toHaveLength(1);
    expect(report.optionalSignalDegradations).toHaveLength(1);
  });

  it('keeps feature freeze pending and separates product, release, and optional evidence', () => {
    const outcomes = passingOutcomes();
    outcomes[0] = { ...outcomes[0]!, status: 'failed' };
    const report = buildPrimaryLeagueReleaseGateReport({
      now: Date.parse('2026-08-25T16:00:00.000Z'),
      outcomes,
      readiness: {
        productBlockingFailures: [{ label: 'Rankings stale' }],
        actionableWarnings: [{ label: 'League history' }],
        optionalSignalDegradations: [{ label: 'Experimental model' }],
      },
      rehearsal: { status: 'passed', failures: [] },
      operational: {
        realProviderRehearsal: { status: 'scheduled', completedAt: null },
      },
    });

    expect(report.status).toBe('blocked');
    expect(report.featureFreeze.status).toBe('pending');
    expect(report.productBlockingFailures).toHaveLength(2);
    expect(report.releaseBlockingFailures).toEqual([
      expect.objectContaining({ key: 'build' }),
    ]);
    expect(report.actionableWarnings).toHaveLength(1);
    expect(report.optionalSignalDegradations).toHaveLength(1);
  });

  it.each([null, 'not-a-timestamp', '2026-09-05T20:00:01.000Z'])(
    'rejects passed rehearsal evidence without a valid completion time: %s',
    (completedAt) => {
      const report = buildPrimaryLeagueReleaseGateReport({
        now: Date.parse('2026-09-05T20:00:00.000Z'),
        outcomes: passingOutcomes(),
        readiness: { productBlockingFailures: [] },
        rehearsal: { status: 'passed', failures: [] },
        operational: {
          realProviderRehearsal: recordedPass(completedAt),
        },
      });

      expect(report.status).toBe('blocked');
      expect(report.featureFreeze.status).toBe('pending');
      expect(report.productBlockingFailures).toEqual([
        expect.objectContaining({ key: 'real-provider-rehearsal' }),
      ]);
    }
  );

  it('blocks a recorded pass that lacks required exercises and names them', () => {
    const report = buildPrimaryLeagueReleaseGateReport({
      now: Date.parse('2026-09-05T20:00:00.000Z'),
      outcomes: passingOutcomes(),
      readiness: { productBlockingFailures: [] },
      rehearsal: { status: 'passed', failures: [] },
      operational: {
        realProviderRehearsal: recordedPass(undefined, ['conflicting-pick-correction', 'extra-pick-removal']),
      },
    });
    expect(report.status).toBe('blocked');
    expect(report.productBlockingFailures).toEqual([expect.objectContaining({
      key: 'real-provider-rehearsal',
      message: expect.stringContaining('missing exercises with a result and evidence: conflicting-pick-correction, extra-pick-removal'),
    })]);
  });

  it('blocks the legacy status-only record and names every exercise', () => {
    const report = buildPrimaryLeagueReleaseGateReport({
      now: Date.parse('2026-09-05T20:00:00.000Z'),
      outcomes: passingOutcomes(),
      readiness: { productBlockingFailures: [] },
      rehearsal: { status: 'passed', failures: [] },
      operational: { realProviderRehearsal: { status: 'passed', completedAt: '2026-09-05T19:45:00.000Z' } },
    });
    const [failure] = report.productBlockingFailures as { message: string }[];
    for (const key of realProviderRehearsalExercises) expect(failure?.message).toContain(key);
  });

  it('blocks a failed exercise and a pass without exercised entry points', () => {
    const failedExercise = recordedPass();
    failedExercise.exercises['reconciliation'] = { result: 'failed', evidence: 'Summary never appeared.' };
    const noEntryPoints = { ...recordedPass(), entryPoints: [] };
    for (const [record, expected] of [[failedExercise, 'failed exercises: reconciliation'], [noEntryPoints, 'rehearsal contract']] as const) {
      const report = buildPrimaryLeagueReleaseGateReport({
        now: Date.parse('2026-09-05T20:00:00.000Z'),
        outcomes: passingOutcomes(),
        readiness: { productBlockingFailures: [] },
        rehearsal: { status: 'passed', failures: [] },
        operational: { realProviderRehearsal: record },
      });
      expect(report.productBlockingFailures).toEqual([expect.objectContaining({ message: expect.stringContaining(expected) })]);
    }
  });

  it('decodes a complete pass and rejects a record missing any exercise', () => {
    expect(decodeRealProviderRehearsalPass(recordedPass())).toEqual(recordedPass());
    for (const key of realProviderRehearsalExercises) {
      expect(() => decodeRealProviderRehearsalPass(recordedPass(undefined, [key])), key).toThrow(key);
    }
    expect(() => decodeRealProviderRehearsalPass({ ...recordedPass(), exercises: { ...recordedPass().exercises, reconciliation: { result: 'passed', evidence: '' } } })).toThrow();
  });

  it.each(['', ' ', '\t\n '])('rejects blank rehearsal evidence and entry points %j', blank => {
    expect(() => decodeRealProviderRehearsalPass({ ...recordedPass(), exercises: { ...recordedPass().exercises, reconciliation: { result: 'passed', evidence: blank } } })).toThrow('blank');
    expect(() => decodeRealProviderRehearsalPass({ ...recordedPass(), entryPoints: [blank] })).toThrow('blank');
    expect(() => decodeRealProviderRehearsalPass({ ...recordedPass(), entryPoints: ['web app draft room', blank] })).toThrow('blank');
    const record = { ...recordedPass(), exercises: { ...recordedPass().exercises, reconciliation: { result: 'passed', evidence: blank } } };
    expect(realProviderRehearsalProblems(record, Date.now()).join(' ')).toContain('reconciliation');
  });

  it.each([null, undefined, {}, [], 'unparseable JSON',
    { productBlockingFailures: null },
    { productBlockingFailures: 'invalid' },
    { productBlockingFailures: [], actionableWarnings: {} },
  ])('blocks feature freeze when readiness evidence is missing or malformed: %j', (readiness) => {
    const report = buildPrimaryLeagueReleaseGateReport({
      now: Date.parse('2026-09-05T20:00:00.000Z'),
      outcomes: passingOutcomes(),
      readiness,
      rehearsal: { status: 'passed', failures: [] },
      operational: {
        realProviderRehearsal: recordedPass(),
      },
    });

    expect(report.status).toBe('blocked');
    expect(report.featureFreeze.status).toBe('pending');
    expect(report.productBlockingFailures).toEqual([
      expect.objectContaining({ key: 'draft-readiness-report' }),
    ]);
    expect(report.releaseBlockingFailures).toEqual([]);
  });

});

it('records a timed-out command as failed even when its leader exited successfully', async () => {
  const outcome = await runReleaseCommand({ executable: process.execPath, args: ['-e',
    "const child = require('node:child_process').spawn(process.execPath, ['-e', \"process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000);\"], { stdio: ['ignore', 'pipe', 'inherit'] }); child.stdout.once('data', () => process.exit(0));",
  ] }, new AbortController().signal, 500);
  expect(outcome).toMatchObject({ status: 'failed', exitCode: 0 });
});
