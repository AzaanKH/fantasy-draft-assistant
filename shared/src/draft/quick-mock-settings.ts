import { isPlainObject } from '../objects.js';
import { systemClock } from '../units/clock.js';
import { isBoundedInteger } from '../limits.js';
import { FLEX_GROUPS } from '../league/positions.js';
import { createDefaultLeagueSettings, createLeagueSettings, type LeagueSettings } from '../league-settings.js';

/** The rush-attempt bonuses a quick mock offers; a connected league brings its own exact value. */
export const RUSH_ATTEMPT_POINTS = [0, 0.1, 0.2, 0.25, 0.5] as const;
export type RushAttemptPoints = typeof RUSH_ATTEMPT_POINTS[number];

export interface QuickMockPreferences {
  readonly totalTeams: number;
  readonly totalRounds: number;
  readonly reception: 0 | 0.5 | 1;
  readonly passingTouchdown: 4 | 6;
  /** Points per rush attempt. Absent in preferences saved before the option existed, which means none. */
  readonly rushAttempt?: RushAttemptPoints;
}

export function isQuickMockPreferences(value: unknown): value is QuickMockPreferences {
  return isPlainObject(value) && isBoundedInteger(value.totalTeams, 2, 20) && isBoundedInteger(value.totalRounds, 10, 30) &&
    (value.reception === 0 || value.reception === 0.5 || value.reception === 1) &&
    (value.passingTouchdown === 4 || value.passingTouchdown === 6) &&
    (value.rushAttempt === undefined || RUSH_ATTEMPT_POINTS.some((points) => points === value.rushAttempt));
}

export function isLeagueSetupPreferences(value: unknown): value is {
  readonly profile: 'quick-mock' | 'primary-league';
  readonly quickMock: QuickMockPreferences;
} {
  return isPlainObject(value) && (value.profile === 'quick-mock' || value.profile === 'primary-league') && isQuickMockPreferences(value.quickMock);
}

export const DEFAULT_QUICK_MOCK: QuickMockPreferences = {
  totalTeams: 12, totalRounds: 15, reception: 1, passingTouchdown: 4, rushAttempt: 0,
};

export function createQuickMockSettings(preferences: QuickMockPreferences = DEFAULT_QUICK_MOCK, now = systemClock.now()): LeagueSettings {
  const base = createDefaultLeagueSettings(now);
  return createLeagueSettings({
    ...base,
    totalTeams: preferences.totalTeams,
    keepersEnabled: false,
    scoringRules: {
      ...base.scoringRules,
      passing: { ...base.scoringRules.passing, touchdown: preferences.passingTouchdown },
      rushing: { ...base.scoringRules.rushing, attemptBonus: preferences.rushAttempt ?? 0 },
      receiving: { ...base.scoringRules.receiving, reception: preferences.reception, tePremium: 0 },
    },
    rosterRequirements: {
      ...base.rosterRequirements,
      FLEX: { starters: 1, eligiblePositions: [...FLEX_GROUPS.standard] },
      DEF: { starters: 1, max: 2 },
      BENCH: { spots: Math.max(1, preferences.totalRounds - 9) },
    },
  }, now);
}
