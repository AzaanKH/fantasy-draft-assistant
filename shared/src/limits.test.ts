import { describe, expect, it } from 'vitest';
import {
  clampName,
  composeName,
  indexByUniqueName,
  isBoundedInteger,
  isClampedName,
  isDraftSize,
  MAX_DRAFT_ROUNDS,
  MAX_DRAFT_TEAMS,
  MAX_PLAYER_NAME_LENGTH,
  MAX_TEAM_NAME_LENGTH,
} from './limits.js';

describe('resource limits', () => {
  it('accepts integers at both inclusive bounds', () => {
    expect(isBoundedInteger(1, 1, 10)).toBe(true);
    expect(isBoundedInteger(10, 1, 10)).toBe(true);
  });

  it.each([
    ['below the minimum', 0, 1, 10],
    ['above the maximum', 11, 1, 10],
    ['fractional', 1.5, 1, 10],
    ['NaN', Number.NaN, 1, 10],
    ['infinite', Number.POSITIVE_INFINITY, 1, 10],
    ['unsafe, even within the bounds', Number.MAX_SAFE_INTEGER + 1, 0, Number.MAX_VALUE],
    ['a numeric string', '5', 1, 10],
    ['null', null, 1, 10],
  ])('rejects values that are %s', (_label, value, minimum, maximum) => {
    expect(isBoundedInteger(value, minimum, maximum)).toBe(false);
  });

  it('bounds draft sizes before client state is allocated', () => {
    expect(isDraftSize(2, 1)).toBe(true);
    expect(isDraftSize(MAX_DRAFT_TEAMS, MAX_DRAFT_ROUNDS)).toBe(true);
    expect(isDraftSize(1, 14)).toBe(false);
    expect(isDraftSize(MAX_DRAFT_TEAMS + 1, 14)).toBe(false);
    expect(isDraftSize(10, 0)).toBe(false);
    expect(isDraftSize(10, MAX_DRAFT_ROUNDS + 1)).toBe(false);
    expect(isDraftSize('10', 14)).toBe(false);
  });
});


describe('name limits', () => {
  const ellipsis = '…';

  it('keeps names at the limit unchanged and ellipsizes one code unit over', () => {
    expect(clampName('x'.repeat(MAX_PLAYER_NAME_LENGTH), MAX_PLAYER_NAME_LENGTH)).toBe('x'.repeat(MAX_PLAYER_NAME_LENGTH));
    const clamped = clampName('x'.repeat(MAX_PLAYER_NAME_LENGTH + 1), MAX_PLAYER_NAME_LENGTH);
    expect(clamped).toBe(`${'x'.repeat(MAX_PLAYER_NAME_LENGTH - 1)}${ellipsis}`);
    expect(clamped).toHaveLength(MAX_PLAYER_NAME_LENGTH);
    expect(clampName('y'.repeat(MAX_TEAM_NAME_LENGTH + 1), MAX_TEAM_NAME_LENGTH)).toHaveLength(MAX_TEAM_NAME_LENGTH);
  });

  it('is idempotent so clamped names compare equal across boundaries', () => {
    const once = clampName('Team '.repeat(40), MAX_TEAM_NAME_LENGTH);
    expect(clampName(once, MAX_TEAM_NAME_LENGTH)).toBe(once);
  });

  it('never splits a surrogate pair or an emoji grapheme', () => {
    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}';
    const clamped = clampName(`${'a'.repeat(7)}${family}tail`, 10);
    expect(clamped).toBe(`${'a'.repeat(7)}${ellipsis}`);
    expect(clampName('\u{1F3C8}'.repeat(10), 10)).toBe(`${'\u{1F3C8}'.repeat(4)}${ellipsis}`);
    expect(clampName('\u{1F3C8}'.repeat(5), 10)).toBe('\u{1F3C8}'.repeat(5));
  });

  it('counts UTF-16 code units, like an input maxLength', () => {
    expect(clampName('é'.repeat(10), 10)).toBe('é'.repeat(10));
    expect(clampName('é'.repeat(6), 10)).toBe(`${'é'.repeat(4)}${ellipsis}`);
  });

  it('returns only the ellipsis when the first grapheme alone exceeds the limit', () => {
    // A ZWJ chain is one grapheme; cutting it by code point would leave a dangling joiner.
    expect(clampName(`${'\u{1F468}\u200D'.repeat(40)}\u{1F468}`, MAX_PLAYER_NAME_LENGTH)).toBe(ellipsis);
    // A letter under many combining marks is one grapheme too; no mark may be orphaned.
    expect(clampName(`a${'\u0301'.repeat(50)}`, 10)).toBe(ellipsis);
  });

  it('keeps whole ZWJ and combining-mark graphemes that fit and drops the one that does not', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(clampName(`${family}${family}`, 12)).toBe(`${family}${ellipsis}`);
    const accented = `e${'\u0301'.repeat(3)}`;
    expect(clampName(`${accented}${accented}${accented}`, 10)).toBe(`${accented}${accented}${ellipsis}`);
    expect(clampName(`${accented}${'b'.repeat(4)}${accented}`, 10)).toBe(`${accented}${'b'.repeat(4)}${ellipsis}`);
  });

  it('flags clamped names so name joins can refuse them', () => {
    expect(isClampedName(clampName('x'.repeat(MAX_PLAYER_NAME_LENGTH + 1), MAX_PLAYER_NAME_LENGTH))).toBe(true);
    expect(isClampedName('Amon-Ra St. Brown')).toBe(false);
  });

  it('leaves short whitespace alone and reduces oversized whitespace to an ellipsis', () => {
    expect(clampName('   ', MAX_PLAYER_NAME_LENGTH)).toBe('   ');
    expect(clampName(' '.repeat(MAX_PLAYER_NAME_LENGTH + 1), MAX_PLAYER_NAME_LENGTH)).toBe(ellipsis);
    expect(clampName(`${'x'.repeat(5)}${' '.repeat(20)}`, 10)).toBe(`${'x'.repeat(5)}${ellipsis}`);
  });
});

describe('indexByUniqueName', () => {
  it('keeps keys one item carries, drops shared keys, and never keys a clamped name', () => {
    const clamped = clampName(`${'x'.repeat(79)} Bob`, MAX_PLAYER_NAME_LENGTH);
    const items = [{ id: 'a', name: 'Solo' }, { id: 'b', name: 'Twin' }, { id: 'c', name: 'Twin' }, { id: 'd', name: 'Twin' }, { id: 'e', name: clamped }];
    const index = indexByUniqueName(items, (item) => item.name, (item) => item.name.toLowerCase());
    expect([...index].map(([key, item]) => [key, item.id])).toEqual([['solo', 'a']]);
  });
});

describe('composeName', () => {
  it('carries a clamped part into the composed name, where the ellipsis is mid-name', () => {
    const first = clampName(`Bob${' '.repeat(77)}Different`, MAX_PLAYER_NAME_LENGTH);
    expect(first).toBe('Bob…');
    const composed = composeName([first, 'Smith'], MAX_PLAYER_NAME_LENGTH);
    expect(composed).toEqual({ name: 'Bob… Smith', clamped: true });
    expect(isClampedName(composed.name)).toBe(false);
  });

  it('joins whole parts unclamped, skips missing ones, and clamps an over-long join', () => {
    expect(composeName(['Amon-Ra', null, 'St. Brown'], MAX_PLAYER_NAME_LENGTH)).toEqual({ name: 'Amon-Ra St. Brown', clamped: false });
    expect(composeName([], MAX_PLAYER_NAME_LENGTH)).toEqual({ name: '', clamped: false });
    const long = composeName(['x'.repeat(50), 'y'.repeat(50)], MAX_PLAYER_NAME_LENGTH);
    expect(long.name).toHaveLength(MAX_PLAYER_NAME_LENGTH);
    expect(long.clamped).toBe(true);
  });
});
