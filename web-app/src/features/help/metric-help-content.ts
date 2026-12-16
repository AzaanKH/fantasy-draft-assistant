import type { HelpMetric } from '@fantasy-draft/shared/draft';
import { IS_DEMO } from '@/lib/demo-mode';

export const METRIC_HELP = {
  projectedPoints: {
    title: 'Projected points',
    summary: 'Expected fantasy points for the season in your scoring format.',
    detail: 'Projected points measure total scoring. Points over a fill-in starter compare that total with a fill-in starter at the same position (the kind of player still available late), which makes positional value easier to compare.',
  },
  ecr: {
    title: 'Rankings',
    summary: IS_DEMO
      ? 'Model rank: the player-quality baseline for recommendations. Lower ranks are better.'
      : 'Expert consensus rank: the player-quality baseline for recommendations. Lower ranks are better.',
    detail: IS_DEMO
      ? 'Model rank blends an experimental projection model with Sleeper rank. Best value starts from this baseline and also considers your roster, league value, tiers, and draft timing.'
      : 'ECR combines expert rankings. Best value starts from this baseline and also considers your roster, league value, tiers, and draft timing.',
  },
  tier: {
    title: 'Position tier',
    summary: 'A group of players at the same position with similar projected value.',
    detail: 'A lower tier number represents a stronger group. The last available player in a tier matters when the next group has a meaningful drop in projected points.',
  },
  vor: {
    title: 'Pts over a fill-in starter',
    summary: 'Projected fantasy points above a fill-in starter at the same position.',
    detail: 'For example, 240 projected points minus 200 for a fill-in starter gives +40. It helps compare positional value in your league.',
  },
  returnProbability: {
    title: "Chance he's there",
    summary: 'The estimated chance this player is still available at your next selection.',
    detail: 'The estimate uses league draft history calibrated by the current draft market. A lower percentage means waiting is riskier. A higher percentage gives you more room to consider another player, but does not guarantee availability.',
  },
  waitingCost: {
    title: 'Waiting cost',
    summary: 'Expected points lost by waiting until your next selection instead of drafting this player now.',
    detail: 'Waiting cost compares this player with the Expected Next-Pick Alternative: the same-position fallback with the highest probability-weighted value at your next pick. It is part of Draft Timing and is an estimate, not a guarantee.',
  },
  bestPick: {
    title: 'Best value',
    summary: 'The available player who adds the most to your finished roster.',
    detail: `It weighs ${IS_DEMO ? 'model rankings' : 'expert rankings'}, league value, roster needs, useful backups, tier supply and next-pick timing. It can differ from Fits my roster, the default, which follows the rankings among players who still fit your lineup, without value or timing.`,
  },
  rankedFit: {
    title: 'Fits my roster',
    summary: 'The highest-ranked available player who still fits your starting lineup.',
    detail: `The default. It follows ${IS_DEMO ? 'model rankings' : 'expert rankings'} among players who leave enough picks to fill every starting spot. It does not add league value or draft timing; Best value does.`,
  },
  bestPlayer: {
    title: 'Best overall',
    summary: 'The highest-ranked available player, whatever your roster needs.',
    detail: `It follows ${IS_DEMO ? 'model rankings' : 'expert rankings'} alone. Fits my roster limits that order to players who still fit your lineup; Best value also weighs league value and draft timing.`,
  },
  recommendationRank: {
    title: 'Rank for this pick',
    summary: "This player's place among available players in the current view.",
    detail: 'Rank #1 is the first choice. Fits my roster follows the rankings among players who still fit your lineup; Best value also weighs league value and draft timing; Best overall follows the rankings alone. This rank can change as players are drafted.',
  },
} as const satisfies Record<HelpMetric, { readonly title: string; readonly summary: string; readonly detail: string }>;

export type { HelpMetric } from '@fantasy-draft/shared/draft';
