import type { Position } from '@fantasy-draft/shared/league';

/** The facts the "Why now" sentence may draw on. Each is optional: a fact without its input is left out. */
export interface WhyNowFacts {
  readonly position: Position;
  /** The manager's next pick: the one after this when on the clock, otherwise the upcoming one. */
  readonly nextPickLabel: string | null;
  /** Teams picking before that pick, and how many of them still need a starter at the position. */
  readonly teams?: { readonly total: number; readonly needing: number };
  /** The call's tier, only when no stat or reason on screen states it. */
  readonly tier?: { readonly tier: number; readonly remaining: number };
}

/** Said beside the sentence: opponents' needs are context; the availability estimates don't use them. */
export const WHY_NOW_CAVEAT = "Context, not a prediction: other teams' needs don't change the availability estimates.";

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = (value: number): string => WORDS[value] ?? String(value);
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function demandClause({ position, nextPickLabel, teams }: WhyNowFacts): string | null {
  if (!teams || !nextPickLabel || teams.needing < 1 || teams.needing > teams.total) return null;
  const before = `before ${nextPickLabel}`;
  if (teams.total === 1) return `the one team picking ${before} still needs a starting ${position}`;
  const who = teams.needing === teams.total ? `all ${count(teams.total)} teams` : `${count(teams.needing)} of the ${count(teams.total)} teams`;
  return `${who} picking ${before} still need a starting ${position}`;
}

function tierClause({ position, tier }: WhyNowFacts): string | null {
  if (!tier || tier.remaining < 1) return null;
  return tier.remaining === 1
    ? `last ${position} in Tier ${String(tier.tier)}`
    : `only ${count(tier.remaining)} ${position}s left in Tier ${String(tier.tier)}`;
}

/**
 * "Three of the four teams picking before 3.05 still need a starting TE." The one fact the call's figures and the
 * Take now or wait block don't state: who else needs the position before your pick. The tier is added only when the
 * caller found it nowhere else on screen. Null when there is nothing true to say.
 */
export function getWhyNow(facts: WhyNowFacts): string | null {
  const clauses = [demandClause(facts), tierClause(facts)].filter((clause): clause is string => clause !== null);
  return clauses.length > 0 ? clauses.map((clause) => `${capitalize(clause)}.`).join(' ') : null;
}
