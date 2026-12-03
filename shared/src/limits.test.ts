import { describe, expect, it } from 'vitest';
import {
  clampName,
  isBoundedInteger,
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

  it('keeps whole code points when one grapheme exceeds the limit', () => {
    expect(clampName(`a${'́'.repeat(50)}`, 10)).toBe(`a${'́'.repeat(8)}${ellipsis}`);
  });

  it('leaves short whitespace alone and reduces oversized whitespace to an ellipsis', () => {
    expect(clampName('   ', MAX_PLAYER_NAME_LENGTH)).toBe('   ');
    expect(clampName(' '.repeat(MAX_PLAYER_NAME_LENGTH + 1), MAX_PLAYER_NAME_LENGTH)).toBe(ellipsis);
    expect(clampName(`${'x'.repeat(5)}${' '.repeat(20)}`, 10)).toBe(`${'x'.repeat(5)}${ellipsis}`);
  });
});
