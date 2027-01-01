import type { Position } from '@fantasy-draft/shared/league';

/**
 * A name for narrow places: "Christian McCaffrey" → "C. McCaffrey"; suffixes stay ("M. Harrison Jr."), and an
 * already-initialled first name ("A.J. Brown") is kept. A team defense reads "BAL D/ST", never "B. Defense".
 */
export function shortPlayerName(name: string, position?: Position, team?: string): string {
  const trimmed = name.trim();
  if (position === 'DEF') return `${team || trimmed.split(/\s+/)[0] || trimmed} D/ST`;
  const [first, ...rest] = trimmed.split(/\s+/);
  if (!first || rest.length === 0 || first.includes('.')) return trimmed;
  return `${first.charAt(0)}. ${rest.join(' ')}`;
}

const NAME_SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);
/** Words that belong to the surname that follows them: "St. Brown", "Van Ginkel", "De Leon". */
const SURNAME_PARTICLES = new Set(['st.', 'st', 'van', 'von', 'vander', 'de', 'del', 'della', 'der', 'da', 'di', 'du', 'dos', 'la', 'le', 'mac', 'ter', 'ten']);

/** "A.J." or "DJ": a first name that is already initials, so shortening it would lose the player. */
function isInitialsFirstName(first: string): boolean {
  return first.includes('.') || /^[A-Z]{2,3}$/.test(first);
}

interface NameParts {
  readonly first: string;
  /** The surname with its particles ("St. Brown"), without a suffix. */
  readonly surname: string;
  /** Everything after the first name ("Walker III", "St. Brown"). */
  readonly rest: string;
}

function splitName(name: string): NameParts | null {
  const words = name.trim().split(/\s+/);
  if (words.length < 2) return null;
  const core = [...words];
  while (core.length > 2 && NAME_SUFFIXES.has((core[core.length - 1] ?? '').toLowerCase())) core.pop();
  let start = core.length - 1;
  while (start > 1 && SURNAME_PARTICLES.has((core[start - 1] ?? '').toLowerCase())) start -= 1;
  return { first: words[0] ?? '', surname: core.slice(start).join(' '), rest: words.slice(1).join(' ') };
}

/**
 * The Assistant's short names, one policy for every surface:
 * - `surname` for labels that already name the call ("Draft St. Brown", "Best Pick picks Harrison"): the surname with
 *   its particles, without a suffix;
 * - `initial` for tight lineup slots ("K. Walker III", "A. St. Brown").
 * A team defense, a one-word name and an initials-style first name ("A.J. Brown", "DJ Moore") stay whole. With
 * `among` (the other names on screen), a short form another player would share falls back to the full name, so two
 * players never read the same.
 */
export function compactPlayerName(name: string, { form, position, among = [] }: {
  readonly form: 'surname' | 'initial';
  readonly position?: Position;
  readonly among?: Iterable<string>;
}): string {
  const full = name.trim();
  const parts = position === 'DEF' ? null : splitName(full);
  if (!parts || isInitialsFirstName(parts.first)) return full;
  const key = (other: NameParts): string => (form === 'surname' ? other.surname : `${other.first.charAt(0)}. ${other.rest}`).toLowerCase();
  const short = form === 'surname' ? parts.surname : `${parts.first.charAt(0)}. ${parts.rest}`;
  const mine = short.toLowerCase();
  for (const other of among) {
    const trimmed = other.trim();
    if (trimmed === full) continue;
    const otherParts = splitName(trimmed);
    if (otherParts && key(otherParts) === mine) return full;
  }
  return short;
}

/** Longest short name a ~76px board cell shows whole; longer ones drop the initial ("Smith-Njigba"). */
const BOARD_NAME_MAX = 12;

/** The board's narrow-column name: the short name, or the surname alone when even that is too long. */
export function boardPlayerName(name: string, position?: Position, team?: string, maxLength = BOARD_NAME_MAX): string {
  const short = shortPlayerName(name, position, team);
  if (short.length <= maxLength || position === 'DEF') return short;
  const parts = short.split(' ');
  return parts.length > 1 && parts[0]?.endsWith('.') ? parts.slice(1).join(' ') : short;
}
