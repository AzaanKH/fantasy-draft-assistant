/**
 * Break-UI datasets for the Assistant's visual fixture: the same boundary as the demo fixture (the catalog players and
 * the draft store), with realistic worst-case values instead of kind ones. Dev-only: this module is reachable only
 * through the `/__visual/*` harness, which `main.tsx` loads behind `import.meta.env.DEV`.
 *
 * - worst: long, hyphenated and suffixed names, shared surnames and a shared full name, a missing bye and ADP, ranks
 *   past 300, a DEF named the way the live rankings name defenses, a one-player tier, no kickers left, a 16-team league
 *   with long, blank and emoji team names, and a deep bench with every starting slot filled.
 * - empty: no players at all, before the first pick.
 * - one: one available player, one player per team, one pick each, so every count reads exactly 1.
 * - huge: 1,300 players (1,060 available), a 16-team, 20-round draft fifteen rounds in, ranks and ADP past 1,000.
 */
import { createSlotSequence } from '@fantasy-draft/shared/draft';
import type { NFLTeam, NewsStatus, Player, Position, RosterRequirements } from '@fantasy-draft/shared/league';
import { asProbability, asRank, asVor } from '@fantasy-draft/shared/units';
import type { DraftStoreApi, RecordedDraftPick } from '@/stores/draftStore';

export const BREAK_UI_DATASETS = [
  { id: 'demo', label: 'Demo' },
  { id: 'worst', label: 'Worst case' },
  { id: 'empty', label: 'Empty' },
  { id: 'one', label: 'One' },
  { id: 'huge', label: 'Huge' },
] as const;

export type BreakUiDataset = (typeof BREAK_UI_DATASETS)[number]['id'];

/** The `?data=` dataset, or null when the URL does not ask for one (the toggle then stays hidden). */
export function getBreakUiDataset(search: string): BreakUiDataset | null {
  const value = new URLSearchParams(search).get('data');
  if (value === null) return null;
  return BREAK_UI_DATASETS.find((dataset) => dataset.id === value)?.id ?? 'demo';
}

interface PlayerSpec {
  readonly name: string;
  readonly position: Position;
  readonly team: NFLTeam;
  readonly ecrRank: number;
  /** 0 is the catalog's "no bye known" value (the demo builder and the FantasyPros parser both produce it). */
  readonly byeWeek?: number;
  /** null leaves both ADP fields at 0, which the cards show as a missing ADP. */
  readonly adp?: number | null;
  readonly tier?: number;
  readonly newsStatus?: NewsStatus;
  readonly injuryRiskScore?: number;
  readonly survival?: number;
  /** False drops the next-pick label, as a model run without a label would. */
  readonly labelled?: boolean;
}

interface LeagueShape {
  readonly teams: number;
  readonly rounds: number;
  readonly myPickPosition: number;
  /** The lineup and bench, when the default (14 roster spots, no DEF) cannot hold every round. */
  readonly roster?: (base: RosterRequirements) => RosterRequirements;
}

const BYE_BY_TEAM: Readonly<Partial<Record<NFLTeam, number>>> = {
  ARI: 8, ATL: 5, BAL: 7, BUF: 7, CAR: 14, CHI: 5, CIN: 10, CLE: 9, DAL: 10, DEN: 12, DET: 8, GB: 5, HOU: 6,
  IND: 11, JAX: 8, KC: 10, LAC: 12, LAR: 8, LV: 8, MIA: 12, MIN: 6, NE: 14, NO: 11, NYG: 14, NYJ: 9, PHI: 9,
  PIT: 5, SEA: 8, SF: 14, TB: 9, TEN: 10, WAS: 12,
};
const TEAMS = Object.keys(BYE_BY_TEAM) as NFLTeam[];

const FIRST_NAMES = [
  'Aaron', 'Brian', 'Calvin', 'DeVonta', 'Elijah', 'Isaiah', 'Jalen', 'Jaylen', 'Josh', 'Justin', 'Kendrick', 'Keenan',
  'Malik', 'Marquise', 'Michael', 'Nico', 'Puka', 'Rashid', 'Rome', 'Tank', 'Tee', 'Travis', 'Treylon', 'Tyler', 'Xavier',
  'Zay', 'Jahan', 'Christian', 'Darnell', 'Quentin',
] as const;
const LAST_NAMES = [
  'Allen', 'Brown', 'Johnson', 'Williams', 'Smith', 'Jones', 'Davis', 'Moore', 'Thomas', 'Jackson', 'Harris', 'Hill',
  'Robinson', 'Walker', 'Wilson', 'Taylor', 'Anderson', 'Mitchell', 'Washington', 'Coleman', 'McConkey', 'Worthy',
  'Pickens', 'Higgins', 'Odunze', 'Egbuka', 'Hampton', 'Etienne', 'Pacheco', 'Pollard', 'Dotson', 'Mims', 'Reed',
  'Shaheed', 'Waddle', 'Addison', 'London', 'Kirk', 'Lockett', 'Wicks',
] as const;

/** A realistic name for generated depth: real first and last names, so surnames repeat the way they do in a catalog. */
function generatedName(index: number): string {
  const first = FIRST_NAMES[index % FIRST_NAMES.length] ?? 'Jalen';
  const last = LAST_NAMES[Math.floor(index / FIRST_NAMES.length) % LAST_NAMES.length] ?? 'Smith';
  return `${first} ${last}`;
}

/** Skill positions in a typical ECR mix; kickers and defenses only where `special` allows them. */
function generatedPosition(rank: number, special: boolean): Position {
  // One kicker and one defense per 18 ranks, in WR slots, so quarterbacks still go at a normal rate.
  if (special && rank % 18 === 8) return 'K';
  if (special && rank % 18 === 17) return 'DEF';
  return (['RB', 'WR', 'WR', 'RB', 'QB', 'WR', 'TE', 'RB', 'WR'] as const)[rank % 9] ?? 'WR';
}

/**
 * Generated depth without duplicate units: one defense per NFL team (none for `reserved` teams a featured defense
 * already uses) and at most one kicker per team, so the catalog never lists a team's defense twice.
 */
function createDepthGenerator(reserved: ReadonlySet<NFLTeam>): (rank: number, special: boolean) => { readonly position: Position; readonly team: NFLTeam; readonly name: string } {
  const defenses = TEAMS.filter((team) => !reserved.has(team));
  let kickers = 0;
  return (rank, special) => {
    const wanted = generatedPosition(rank, special);
    const team = TEAMS[rank % TEAMS.length] ?? 'ARI';
    if (wanted === 'DEF') {
      const defense = defenses.shift();
      if (defense) return { position: 'DEF', team: defense, name: `${defense} Defense` };
    } else if (wanted === 'K' && kickers < TEAMS.length) {
      kickers += 1;
      return { position: 'K', team, name: generatedName(rank) };
    }
    const position = wanted === 'DEF' || wanted === 'K' ? 'WR' : wanted;
    return { position, team, name: generatedName(rank) };
  };
}

function basePoints(position: Position): number {
  return { QB: 380, RB: 300, WR: 310, TE: 230, K: 150, DEF: 135 }[position];
}

/** Every catalog player from specs, with position ranks and tiers derived the way the live catalog orders them. */
function buildPlayers(template: Player, specs: readonly PlayerSpec[], prefix: string, nextPick: { readonly number: number; readonly label: string } | null): Player[] {
  const sorted = [...specs].sort((first, second) => first.ecrRank - second.ecrRank);
  const positionCounts = new Map<Position, number>();
  return sorted.map((spec, index): Player => {
    const positionalRank = (positionCounts.get(spec.position) ?? 0) + 1;
    positionCounts.set(spec.position, positionalRank);
    const tier = spec.tier ?? Math.min(12, 1 + Math.floor((positionalRank - 1) / 4));
    const projectedPoints = Math.max(40, basePoints(spec.position) - positionalRank * (spec.position === 'K' || spec.position === 'DEF' ? 1.6 : 3.4));
    const adp = spec.adp === undefined ? spec.ecrRank + (index % 5) * 0.7 - 1.3 : spec.adp;
    const survival = spec.survival ?? Math.min(0.97, Math.max(0.02, (spec.ecrRank - (nextPick?.number ?? 0) + 6) / 30));
    return {
      ...template,
      id: `${prefix}-${String(index + 1)}`,
      name: spec.name,
      position: spec.position,
      team: spec.team,
      stackPartnerTeam: spec.team,
      byeWeek: spec.byeWeek ?? BYE_BY_TEAM[spec.team] ?? 0,
      ecrRank: asRank(spec.ecrRank),
      positionalRank: asRank(positionalRank),
      sleeperAdp: adp ?? spec.ecrRank,
      sleeperSearchRank: spec.ecrRank,
      consensusAdp: adp ?? 0,
      marketAdp: adp ?? 0,
      marketRank: spec.ecrRank,
      leagueAdjustedMarketRank: spec.ecrRank,
      historicalExpectedPick: spec.ecrRank,
      consensusMarketPick: spec.ecrRank,
      sleeperTimingPick: spec.ecrRank,
      projectedPoints,
      ceilingScore: projectedPoints * 1.12,
      floorScore: projectedPoints * 0.8,
      valueOverReplacement: asVor(Math.round((projectedPoints - basePoints(spec.position) * 0.55) * 10) / 10),
      valueScore: Math.max(-4, 6 - positionalRank / 6),
      tier,
      fantasyProsTier: tier,
      tierSource: 'league-projection',
      tierDropoffScore: positionalRank % 4 === 0 ? 0.82 : 0.2,
      tierDropoffPoints: positionalRank % 4 === 0 ? 18.5 : 2.4,
      newsStatus: spec.newsStatus ?? 'healthy',
      // The catalog's risk scores run 1-10 (player-risk.ts); most players are low risk.
      injuryRiskScore: spec.injuryRiskScore ?? 2.5,
      uncertaintyScore: 3 + (index % 4),
      nextPickSurvivalProbability: asProbability(survival),
      nextPickNumber: nextPick?.number,
      nextPickLabel: spec.labelled === false ? undefined : nextPick?.label,
      picksUntilNextPick: nextPick ? Math.max(0, nextPick.number - 1) : undefined,
      highlightLevel: 'neutral',
    };
  });
}

/** Seats the draft: each team's picks in snake order, mine from `mine` and everyone else's from `others`, best first. */
function seedDraft(store: DraftStoreApi, league: LeagueShape, players: readonly Player[], picks: number, mine: ReadonlySet<string>, teamName: (teamIndex: number) => string, now: number): void {
  const order = createSlotSequence({ type: 'snake', teams: league.teams, rounds: league.rounds });
  const myIndex = league.myPickPosition - 1;
  const myQueue = players.filter((player) => mine.has(player.id));
  const otherQueue = players.filter((player) => !mine.has(player.id) && player.id.includes('-drafted-'));
  const draftHistory: RecordedDraftPick[] = [];
  for (let pickNumber = 1; pickNumber <= picks; pickNumber += 1) {
    const teamIndex = order.at(pickNumber).teamIndex;
    const player = teamIndex === myIndex ? myQueue.shift() : otherQueue.shift();
    if (!player) throw new Error(`Break-UI fixture ran out of players at pick ${String(pickNumber)}`);
    draftHistory.push({ pickNumber, playerId: player.id, playerName: player.name, position: player.position, teamIndex,
      teamName: teamName(teamIndex), timestamp: now, source: 'sync' });
  }
  const { config } = store.getState();
  store.setState({
    config: {
      ...config, totalTeams: league.teams, totalRounds: league.rounds, myPickPosition: league.myPickPosition, draftType: 'snake',
      rosterRequirements: league.roster ? league.roster(config.rosterRequirements) : config.rosterRequirements,
    },
    draftHistory,
    draftProgress: { anchor: { kind: 'carry', pickNumber: picks + 1 }, historyLength: draftHistory.length },
    shortlistedPlayerIds: [],
    keepersInitialized: true,
  });
}

/** The pick after `picks`, at this team's next turn. */
function myNextPick(league: LeagueShape, picks: number): { readonly number: number; readonly label: string } | null {
  const order = createSlotSequence({ type: 'snake', teams: league.teams, rounds: league.rounds });
  for (let pickNumber = picks + 1; pickNumber <= league.teams * league.rounds; pickNumber += 1) {
    if (order.at(pickNumber).teamIndex === league.myPickPosition - 1) return { number: pickNumber, label: order.label(pickNumber) };
  }
  return null;
}

/** Sleeper team names are free text with no length limit the app enforces: long, blank, emoji and two-letter ones. */
const WORST_TEAM_NAMES: Readonly<Record<number, string>> = {
  1: 'The Amon-Ra St. Brown Appreciation Society',
  2: 'Jo',
  3: 'Aleksandra Wiśniewska-Kowalczyk',
  4: '',
  5: '🦊 Fox Den',
  6: 'Kenneth Walker Texas Ranger III',
  7: 'My Team',
};

const WORST_LEAGUE: LeagueShape = { teams: 16, rounds: 18, myPickPosition: 8 };
const WORST_PICKS = 13 * WORST_LEAGUE.teams;

/** My thirteen picks: every starting slot filled (FLEX included) plus a four-deep bench, five starters on one bye. */
const WORST_MINE: readonly PlayerSpec[] = [
  { name: 'Kenneth Walker III', position: 'RB', team: 'SEA', ecrRank: 8 },
  { name: 'Marvin Harrison Jr.', position: 'WR', team: 'ARI', ecrRank: 25 },
  { name: 'Equanimeous St. Brown', position: 'WR', team: 'NO', ecrRank: 40, byeWeek: 8 },
  { name: 'Javonte Williams', position: 'RB', team: 'DAL', ecrRank: 57, byeWeek: 8 },
  { name: 'Christian Watson', position: 'WR', team: 'GB', ecrRank: 72 },
  { name: 'Patrick Mahomes II', position: 'QB', team: 'KC', ecrRank: 89 },
  { name: 'Brock Bowers', position: 'TE', team: 'LV', ecrRank: 104 },
  { name: 'Michael Pittman Jr.', position: 'WR', team: 'IND', ecrRank: 121 },
  { name: 'Brian Thomas Jr.', position: 'WR', team: 'JAX', ecrRank: 136 },
  { name: 'Jacksonville Jaguars', position: 'DEF', team: 'JAX', ecrRank: 153 },
  { name: "Ka'imi Fairbairn", position: 'K', team: 'HOU', ecrRank: 168, byeWeek: 8 },
  { name: 'Jacory Croskey-Merritt', position: 'RB', team: 'WAS', ecrRank: 185 },
  { name: 'Mike Williams', position: 'WR', team: 'NYJ', ecrRank: 200 },
];

/** The board's top: the names that break things, never drafted, spread down the list the way real data mixes them. */
const WORST_AVAILABLE: readonly PlayerSpec[] = [
  { name: 'Amon-Ra St. Brown', position: 'WR', team: 'DET', ecrRank: 209, byeWeek: 8, adp: 206.4, survival: 0.004, labelled: false },
  { name: 'Jaxon Smith-Njigba', position: 'WR', team: 'SEA', ecrRank: 210, adp: 211.8, survival: 0.12 },
  { name: 'Marquez Valdes-Scantling', position: 'WR', team: 'NO', ecrRank: 212, byeWeek: 0, adp: null, survival: 0.995 },
  { name: 'Mike Williams', position: 'WR', team: 'PIT', ecrRank: 214, survival: 0.91, newsStatus: 'limited', injuryRiskScore: 8.6 },
  { name: 'Jameson Williams', position: 'WR', team: 'DET', ecrRank: 216, survival: 0.88 },
  { name: "Lil'Jordan Humphrey", position: 'WR', team: 'DEN', ecrRank: 219, survival: 0.84 },
  { name: 'A.J. Brown', position: 'WR', team: 'PHI', ecrRank: 221, survival: 0.8 },
  { name: 'Christian McCaffrey', position: 'RB', team: 'SF', ecrRank: 223, newsStatus: 'questionable', injuryRiskScore: 7.4, survival: 0.62 },
  { name: "D'Andre Swift", position: 'RB', team: 'CHI', ecrRank: 226, survival: 0.97 },
  { name: 'Bo Nix', position: 'QB', team: 'DEN', ecrRank: 231 },
  { name: 'T.J. Hockenson', position: 'TE', team: 'MIN', ecrRank: 238, tier: 12 },
  { name: 'San Francisco 49ers', position: 'DEF', team: 'SF', ecrRank: 312, adp: null },
  { name: 'New England Patriots', position: 'DEF', team: 'NE', ecrRank: 318 },
];

function seedWorst(store: DraftStoreApi, template: Player, now: number): Player[] {
  const nextPick = myNextPick(WORST_LEAGUE, WORST_PICKS);
  const used = new Set([...WORST_MINE, ...WORST_AVAILABLE].map((spec) => spec.ecrRank));
  const otherCount = WORST_PICKS - WORST_MINE.length;
  const generated: PlayerSpec[] = [];
  const depth = createDepthGenerator(new Set(['JAX', 'SF', 'NE']));
  for (let rank = 1; generated.length < otherCount + 70; rank += 1) {
    if (used.has(rank)) continue;
    // Kickers and defenses only among the drafted depth: every kicker is gone, so K shows its drafted-out state.
    const drafted = generated.length < otherCount;
    generated.push({ ...depth(rank, drafted), ecrRank: rank });
  }
  // Generated TEs stop at Tier 11, so T.J. Hockenson's Tier 12 holds exactly one player.
  const capped = generated.map((spec, index) => ({ spec, drafted: index < otherCount }));
  const specs = [...WORST_MINE, ...WORST_AVAILABLE, ...capped.map(({ spec }) => spec)];
  const players = buildPlayers(template, specs, 'break-worst', nextPick).map((player) => {
    if (player.position === 'TE' && player.tier >= 12 && player.name !== 'T.J. Hockenson') return { ...player, tier: 11, fantasyProsTier: 11 };
    return player;
  });
  const draftedNames = new Set(capped.filter(({ drafted }) => drafted).map(({ spec }) => spec.ecrRank));
  const mineRanks = new Set(WORST_MINE.map((spec) => spec.ecrRank));
  const renamed = players.map((player) => {
    if (mineRanks.has(player.ecrRank)) return { ...player, id: `break-worst-mine-${String(player.ecrRank)}` };
    if (draftedNames.has(player.ecrRank)) return { ...player, id: `break-worst-drafted-${String(player.ecrRank)}` };
    return player;
  });
  const mine = new Set(renamed.filter((player) => mineRanks.has(player.ecrRank)).map((player) => player.id));
  seedDraft(store, WORST_LEAGUE, renamed, WORST_PICKS, mine, (teamIndex) => WORST_TEAM_NAMES[teamIndex] ?? `Team ${String(teamIndex + 1)}`, now);
  return renamed;
}

function seedEmpty(store: DraftStoreApi): Player[] {
  store.setState({
    draftHistory: [],
    draftProgress: { anchor: { kind: 'carry', pickNumber: 1 }, historyLength: 0 },
    shortlistedPlayerIds: [],
    keepersInitialized: true,
  });
  return [];
}

const ONE_LEAGUE: LeagueShape = { teams: 10, rounds: 14, myPickPosition: 10 };

/** Ten teams with one player each, and one player left: I am on the clock at 2.01 with a quarterback. */
function seedOne(store: DraftStoreApi, template: Player, now: number): Player[] {
  const nextPick = myNextPick(ONE_LEAGUE, 11);
  const others: PlayerSpec[] = [
    { name: 'Bijan Robinson', position: 'RB', team: 'ATL', ecrRank: 1 },
    { name: "Ja'Marr Chase", position: 'WR', team: 'CIN', ecrRank: 2 },
    { name: 'Saquon Barkley', position: 'RB', team: 'PHI', ecrRank: 3 },
    { name: 'Justin Jefferson', position: 'WR', team: 'MIN', ecrRank: 4 },
    { name: 'Jahmyr Gibbs', position: 'RB', team: 'DET', ecrRank: 5 },
    { name: 'CeeDee Lamb', position: 'WR', team: 'DAL', ecrRank: 6 },
    { name: 'Puka Nacua', position: 'WR', team: 'LAR', ecrRank: 7 },
    { name: 'Malik Nabers', position: 'WR', team: 'NYG', ecrRank: 8 },
    { name: 'Derrick Henry', position: 'RB', team: 'BAL', ecrRank: 9 },
  ];
  const specs: PlayerSpec[] = [
    ...others,
    { name: 'Josh Allen', position: 'QB', team: 'BUF', ecrRank: 10 },
    { name: 'Nico Collins', position: 'WR', team: 'HOU', ecrRank: 11, tier: 1, survival: 0.5 },
  ];
  const players = buildPlayers(template, specs, 'break-one', nextPick).map((player) => {
    if (player.ecrRank === 10) return { ...player, id: 'break-one-mine' };
    if (player.ecrRank < 10) return { ...player, id: `break-one-drafted-${String(player.ecrRank)}` };
    return player;
  });
  seedDraft(store, ONE_LEAGUE, players, 10, new Set(['break-one-mine']), (teamIndex) => teamIndex === 9 ? 'My Team' : `Team ${String(teamIndex + 1)}`, now);
  return players;
}

/**
 * A deep 16-team league whose roster holds all 20 rounds: ten starters (one DEF) and a ten-man bench. The default
 * roster holds 14 with no DEF, so fifteen picks there (a DEF among them) left no legal pick and every
 * recommendation, the hero and the lineup preview came up empty.
 */
const HUGE_LEAGUE: LeagueShape = {
  teams: 16, rounds: 20, myPickPosition: 16,
  roster: (base) => ({ ...base, DEF: { starters: 1, max: 1 }, BENCH: { spots: 10 } }),
};
const HUGE_PLAYERS = 1300;
const HUGE_PICKS = 15 * HUGE_LEAGUE.teams;

/** 1,300 players, fifteen rounds of a 16-team draft gone: 1,060 still available, past any unpaginated list. */
function seedHuge(store: DraftStoreApi, template: Player, now: number): Player[] {
  const nextPick = myNextPick(HUGE_LEAGUE, HUGE_PICKS);
  const order = createSlotSequence({ type: 'snake', teams: HUGE_LEAGUE.teams, rounds: HUGE_LEAGUE.rounds });
  const myPicks = new Set<number>();
  for (let pickNumber = 1; pickNumber <= HUGE_PICKS; pickNumber += 1) {
    if (order.at(pickNumber).teamIndex === HUGE_LEAGUE.myPickPosition - 1) myPicks.add(pickNumber);
  }
  const depth = createDepthGenerator(new Set());
  const specs = Array.from({ length: HUGE_PLAYERS }, (_, index): PlayerSpec => ({ ...depth(index, true), ecrRank: index + 1 }));
  const players = buildPlayers(template, specs, 'break-huge', nextPick).map((player) => (
    player.ecrRank <= HUGE_PICKS
      ? { ...player, id: myPicks.has(player.ecrRank) ? `break-huge-mine-${String(player.ecrRank)}` : `break-huge-drafted-${String(player.ecrRank)}` }
      : player
  ));
  const mine = new Set(players.filter((player) => player.id.startsWith('break-huge-mine-')).map((player) => player.id));
  seedDraft(store, HUGE_LEAGUE, players, HUGE_PICKS, mine, (teamIndex) => teamIndex === 15 ? 'My Team' : `Team ${String(teamIndex + 1)}`, now);
  return players;
}

/**
 * Seeds the store for a break-UI dataset and returns its catalog players. Demo leaves the visual fixture as it is.
 */
export function seedBreakUiData(dataset: BreakUiDataset, store: DraftStoreApi, templates: readonly Player[], now: number): Player[] {
  const template = templates[0];
  if (!template) throw new Error('Break-UI fixture requires a player template');
  switch (dataset) {
    case 'demo': return [...templates];
    case 'worst': return seedWorst(store, template, now);
    case 'empty': return seedEmpty(store);
    case 'one': return seedOne(store, template, now);
    case 'huge': return seedHuge(store, template, now);
  }
}
