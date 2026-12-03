/** Resource bounds for supported fantasy leagues, applied before allocating client state. */
export const MAX_DRAFT_TEAMS = 32;
export const MAX_DRAFT_ROUNDS = 40;
export const MAX_DRAFT_PICKS = MAX_DRAFT_TEAMS * MAX_DRAFT_ROUNDS;
export const MAX_ROSTER_SPOTS = 40;

export function isBoundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

export function isDraftSize(teams: unknown, rounds: unknown): boolean {
  return isBoundedInteger(teams, 2, MAX_DRAFT_TEAMS) && isBoundedInteger(rounds, 1, MAX_DRAFT_ROUNDS);
}

/**
 * Name bounds, in UTF-16 code units: what `String#length` and an input's `maxLength` count.
 * Real player names stay under 30 and provider team names under 35, so these leave ample headroom
 * while keeping absurd provider or stored text out of client state and the UI.
 */
export const MAX_PLAYER_NAME_LENGTH = 80;
export const MAX_TEAM_NAME_LENGTH = 100;

const ELLIPSIS = '…';
let graphemes: Intl.Segmenter | undefined;

/**
 * Returns a name that fits `maximum`. Names within the bound are returned unchanged; longer ones are
 * cut on a grapheme boundary, lose trailing whitespace, and end with an ellipsis. When not even the
 * first grapheme fits, the result is the ellipsis alone. Clamping is idempotent, so clamped names
 * still compare equal after another pass through a boundary.
 */
export function clampName(value: string, maximum: number): string {
  if (value.length <= maximum) return value;
  const budget = maximum - ELLIPSIS.length;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let kept = '';
  for (const { segment } of graphemes.segment(value)) {
    if (kept.length + segment.length > budget) break;
    kept += segment;
  }
  return `${kept.trimEnd()}${ELLIPSIS}`;
}

/**
 * True when `clampName` may have cut this name. A clamped name no longer identifies one player:
 * `"x".repeat(79) + " Alice"` and `"x".repeat(79) + " Bob"` clamp to the same text. Name-based joins
 * therefore never use a clamped name as a key; only provider or canonical IDs can resolve it.
 */
export function isClampedName(name: string): boolean {
  return name.endsWith(ELLIPSIS);
}

/**
 * Joins decoded name parts, such as a first and last name, into one name that fits `maximum`. Each
 * part was bounded on decode, so a cut part leaves its ellipsis mid-name (`"Bob… Smith"`), where
 * `isClampedName` cannot see it and normalization strips it. `clamped` carries that state instead:
 * the name is clamped when any part was or when the joined name itself was cut, and a clamped name
 * never keys a name join.
 */
export function composeName(
  parts: readonly (string | null | undefined)[],
  maximum: number
): { readonly name: string; readonly clamped: boolean } {
  const present = parts.filter((part): part is string => Boolean(part));
  const name = clampName(present.join(' '), maximum);
  return { name, clamped: isClampedName(name) || present.some(isClampedName) };
}

/**
 * Indexes items by a name-derived key, keeping only keys exactly one item carries: a key two items
 * share is ambiguous and resolves to neither. An item whose name `clampName` cut never keys at all,
 * because the text that told two long names apart is gone.
 */
export function indexByUniqueName<T>(
  items: Iterable<T>,
  nameOf: (item: T) => string,
  keyOf: (item: T) => string
): Map<string, T> {
  const unique = new Map<string, T>();
  const ambiguous = new Set<string>();
  for (const item of items) {
    if (isClampedName(nameOf(item))) continue;
    const key = keyOf(item);
    if (ambiguous.has(key)) continue;
    if (unique.has(key)) {
      unique.delete(key);
      ambiguous.add(key);
    } else {
      unique.set(key, item);
    }
  }
  return unique;
}
