import { CATALOG, catalogPath } from '@fantasy-draft/shared/catalog';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OFFENSIVE_POSITIONS, type Position } from '@fantasy-draft/shared/league';
import { decodeFantasyProsSnapshot, decodeLeagueSurvivalModel, decodeTeamEnvDataFile, decodePredictionsDataFile, decodeKeeperFile } from '@fantasy-draft/shared/catalog';
import { isClampedName } from '@fantasy-draft/shared/units';
import { decodeLeagueHistory } from './script-file-schemas.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const JSON_OUTPUT = join(REPO_ROOT, catalogPath(CATALOG.prepReport));
const MARKDOWN_OUTPUT = join(REPO_ROOT, 'docs', 'draft-prep-report.md');
const POSITIONS = OFFENSIVE_POSITIONS;

type Pick = ReturnType<typeof decodeLeagueHistory>['seasons'][number]['picks'][number];

function normalizePlayerName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function countAtOrBefore(picks: readonly Pick[], position: Position, maxPick: number): number {
  return picks.filter(
    (pick) => !pick.isKeeper && pick.position === position && pick.pickNo <= maxPick
  ).length;
}

function findFirstFreshPick(picks: readonly Pick[], position: Position): number | null {
  return picks.find((pick) => !pick.isKeeper && pick.position === position)?.pickNo ?? null;
}

async function readJson<A>(path: string, decode: (value: unknown) => A): Promise<A> {
  return decode(JSON.parse(await readFile(path, 'utf8')));
}

export async function readOptionalJson(path: string): Promise<ReturnType<typeof decodeKeeperFile> | null> {
  try {
    await access(path);
    return await readJson(path, decodeKeeperFile);
  } catch {
    return null;
  }
}

function markdownTable(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map((value) => value === null || value === undefined ? '-' : String(value as string | number | boolean)).join(' | ')} |`),
  ].join('\n');
}

async function main(): Promise<void> {
  const [history, survival, fantasyPros, teamEnvironment, predictions, currentKeepers] =
    await Promise.all([
      readJson(join(REPO_ROOT, catalogPath(CATALOG.leagueHistory)), decodeLeagueHistory),
      readJson(join(REPO_ROOT, catalogPath(CATALOG.survival)), value => decodeLeagueSurvivalModel(value, { onWarning: console.warn })),
      readJson(join(REPO_ROOT, catalogPath(CATALOG.snapshot)), decodeFantasyProsSnapshot),
      readJson(join(REPO_ROOT, catalogPath(CATALOG.environment)), value => decodeTeamEnvDataFile(value, { onWarning: console.warn })),
      readJson(join(REPO_ROOT, catalogPath(CATALOG.predictions)), value => decodePredictionsDataFile(value, { onWarning: console.warn })),
      readOptionalJson(
        join(REPO_ROOT, catalogPath(CATALOG.keepers))
      ),
    ]);

  const historicalRoomTrends = history.seasons.map((season) => {
    const freshPicks = season.picks.filter((pick) => !pick.isKeeper);
    return {
      season: season.season,
      userSlot: season.userSlot,
      freshPickCount: freshPicks.length,
      keeperCount: season.picks.length - freshPicks.length,
      firstFreshPickByPosition: Object.fromEntries(
        POSITIONS.map((position) => [position, findFirstFreshPick(season.picks, position)])
      ),
      top50FreshPicksByPosition: Object.fromEntries(
        POSITIONS.map((position) => [position, countAtOrBefore(season.picks, position, 50)])
      ),
      userDraftSequence: season.userPicks.map(
        (pick) => `${String(pick.round)}:${pick.playerName}(${pick.position})${pick.isKeeper ? '[K]' : ''}`
      ),
    };
  });

  // Keepers join rankings by name, and a clamped name may belong to several players, so it never
  // joins: a clamped keeper reports no ranking match and excludes no ranking.
  const nameKey = (name: string, position: Position): string | null =>
    isClampedName(name) ? null : `${normalizePlayerName(name)}:${position}`;
  const rankingNames = new Set(
    fantasyPros.rankings.flatMap((ranking) => nameKey(ranking.name, ranking.position) ?? [])
  );
  const keeperNames = new Set(
    (currentKeepers?.keepers ?? []).flatMap((keeper) => nameKey(keeper.playerName, keeper.position) ?? [])
  );
  for (const keeper of currentKeepers?.keepers ?? []) {
    const keeperKey = nameKey(keeper.playerName, keeper.position);
    if (keeperKey === null || !rankingNames.has(keeperKey)) {
      console.warn(`Current keeper has no ranking match: ${keeper.playerName} (${keeper.position}).`);
    }
  }
  const currentTiers = Object.fromEntries(
    POSITIONS.map((position) => [
      position,
      fantasyPros.rankings
        .filter((ranking) =>
          ranking.position === position &&
          !keeperNames.has(nameKey(ranking.name, ranking.position) ?? '')
        )
        .slice(0, position === 'QB' || position === 'TE' ? 12 : 18)
        .map((ranking) => ({
          rank: ranking.rank,
          positionalRank: ranking.positionalRank,
          name: ranking.name,
        })),
    ])
  ) as Record<(typeof POSITIONS)[number], Array<{
    rank: number;
    positionalRank: number;
    name: string;
  }>>;

  const report = {
    generatedAt: new Date().toISOString(),
    leagueName: history.leagueName,
    currentSeason: fantasyPros.metadata.season,
    canonicalApproach: '../docs/draft-approach.md',
    keeperStatus: currentKeepers ?? {
      updatedAt: null,
      season: fantasyPros.metadata.season,
      keepers: [],
      note: 'No current keeper file loaded. Add current keepers shortly before the draft.',
    },
    artifactFreshness: {
      fantasyProsRefreshedAt: fantasyPros.metadata.refreshedAt,
      survivalModelGeneratedAt: survival.generatedAt,
      teamEnvironmentGeneratedAt: teamEnvironment.generatedAt,
      predictionsGeneratedAt: predictions.generatedAt,
    },
    scoringNotes: [
      'Current projections add +0.20 points per rush attempt.',
      'Current TE projections add +0.50 points per reception on top of base PPR.',
    ],
    historicalRoomTrends,
    leaguePositionSummary: survival.positions,
    currentFantasyProsTiers: currentTiers,
    draftDayChecklist: [
      'Run pnpm prepare:draft during draft week.',
      'Enter the final keeper list in data/league-history/current-keepers.json when announced.',
      'Run pnpm report:draft-prep after keeper changes.',
      'Use best-ball ADP as external market context only; do not replace league-specific survival.',
    ],
  };

  await mkdir(dirname(JSON_OUTPUT), { recursive: true });
  await mkdir(dirname(MARKDOWN_OUTPUT), { recursive: true });
  await writeFile(JSON_OUTPUT, `${JSON.stringify(report, null, 2)}\n`);

  const trendRows = historicalRoomTrends.map((season) => [
    season.season,
    season.keeperCount,
    season.firstFreshPickByPosition.QB,
    season.top50FreshPicksByPosition.QB,
    season.firstFreshPickByPosition.TE,
    season.top50FreshPicksByPosition.TE,
    season.top50FreshPicksByPosition.RB,
    season.top50FreshPicksByPosition.WR,
  ]);
  const keeperLines = report.keeperStatus.keepers.length > 0
    ? report.keeperStatus.keepers.map(
        (keeper) =>
          `- ${keeper.playerName} (${keeper.position})${keeper.isMyKeeper ? ' [MY KEEPER]' : ''}`
      ).join('\n')
    : '- No current keepers loaded yet.';

  await writeFile(
    MARKDOWN_OUTPUT,
    `# Draft Prep Report

Generated: ${report.generatedAt}

Canonical strategy principles: [draft-approach.md](./draft-approach.md)

## Artifact Freshness

${markdownTable(
  ['Artifact', 'Source timestamp'],
  [
    ['FantasyPros', report.artifactFreshness.fantasyProsRefreshedAt],
    ['League survival', report.artifactFreshness.survivalModelGeneratedAt],
    ['Team environment', report.artifactFreshness.teamEnvironmentGeneratedAt],
    ['Predictions', report.artifactFreshness.predictionsGeneratedAt],
  ]
)}

## Historical Room Trends

Fresh picks exclude keepers.

${markdownTable(
  ['Season', 'Keepers', 'First QB', 'QB Top 50', 'First TE', 'TE Top 50', 'RB Top 50', 'WR Top 50'],
  trendRows
)}

## Current Keepers

${keeperLines}

## Current FantasyPros QB Tier

Listed current keepers are excluded from the available-player tier snapshots.

${markdownTable(
  ['Overall', 'QB', 'Player'],
  report.currentFantasyProsTiers.QB.map((player) => [player.rank, player.positionalRank, player.name])
)}

## Current FantasyPros TE Tier

${markdownTable(
  ['Overall', 'TE', 'Player'],
  report.currentFantasyProsTiers.TE.map((player) => [player.rank, player.positionalRank, player.name])
)}

## Draft-Week Checklist

${report.draftDayChecklist.map((item) => `- ${item}`).join('\n')}
`
  );

  console.log(`Draft prep JSON written to ${JSON_OUTPUT}`);
  console.log(`Draft prep Markdown written to ${MARKDOWN_OUTPUT}`);
}

const entryPoint = process.argv[1];
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  main().catch((error: unknown) => {
    console.error('Draft prep report generation failed:', error);
    process.exit(1);
  });
}
