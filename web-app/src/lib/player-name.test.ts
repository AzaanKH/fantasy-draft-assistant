import { describe, expect, it } from 'vitest';
import { boardPlayerName, compactPlayerName, shortPlayerName } from './player-name';

describe('shortPlayerName', () => {
  it('initials the first name and keeps suffixes and initialled names', () => {
    expect(shortPlayerName('Christian McCaffrey')).toBe('C. McCaffrey');
    expect(shortPlayerName('Marvin Harrison Jr.')).toBe('M. Harrison Jr.');
    expect(shortPlayerName('A.J. Brown')).toBe('A.J. Brown');
  });

  it('names a team defense by team, never as an initialled "Defense"', () => {
    expect(shortPlayerName('BAL Defense', 'DEF', 'BAL')).toBe('BAL D/ST');
    expect(shortPlayerName('Baltimore Ravens', 'DEF', 'BAL')).toBe('BAL D/ST');
    expect(shortPlayerName('BAL Defense', 'DEF')).toBe('BAL D/ST');
  });
});

describe('boardPlayerName', () => {
  it('drops the initial only when the short name is too long for a narrow cell', () => {
    expect(boardPlayerName('Christian McCaffrey', 'RB')).toBe('C. McCaffrey');
    expect(boardPlayerName('Jaxon Smith-Njigba', 'WR')).toBe('Smith-Njigba');
  });
});

describe('compactPlayerName', () => {
  const surname = (name: string, among?: readonly string[]) => compactPlayerName(name, { form: 'surname', among });
  const initial = (name: string, among?: readonly string[]) => compactPlayerName(name, { form: 'initial', among });

  it('keeps suffixes in the initial form and drops them from the surname form', () => {
    expect(initial('Kenneth Walker III')).toBe('K. Walker III');
    expect(surname('Kenneth Walker III')).toBe('Walker');
    expect(surname('Patrick Mahomes II')).toBe('Mahomes');
  });

  it('keeps surname particles with the surname', () => {
    expect(surname('Amon-Ra St. Brown')).toBe('St. Brown');
    expect(initial('Amon-Ra St. Brown')).toBe('A. St. Brown');
    expect(surname('Marquez Valdes-Scantling')).toBe('Valdes-Scantling');
  });

  it('keeps initials-style first names, one-word names and defenses whole', () => {
    expect(surname('A.J. Brown')).toBe('A.J. Brown');
    expect(initial('DJ Moore')).toBe('DJ Moore');
    expect(surname('T.J. Hockenson')).toBe('T.J. Hockenson');
    expect(initial('Kyren')).toBe('Kyren');
    expect(compactPlayerName('Jacksonville Jaguars', { form: 'surname', position: 'DEF' })).toBe('Jacksonville Jaguars');
  });

  it('falls back to the full name when another name on screen shares the short form', () => {
    expect(initial('Javonte Williams', ['Jameson Williams', 'Mike Williams'])).toBe('Javonte Williams');
    expect(initial('Mike Williams', ['Jameson Williams'])).toBe('M. Williams');
    expect(surname('Amon-Ra St. Brown', ['Equanimeous St. Brown', 'A.J. Brown'])).toBe('Amon-Ra St. Brown');
    expect(surname('Amon-Ra St. Brown', ['A.J. Brown', 'Marquise Brown'])).toBe('St. Brown');
    // Particles count: "Brown" and "St. Brown" are different surnames.
    expect(surname('Marquise Brown', ['Amon-Ra St. Brown'])).toBe('Brown');
    // The same player (or two players with one full name) cannot be told apart by name, so the short form stays.
    expect(surname('Mike Williams', ['Mike Williams'])).toBe('Williams');
    expect(initial('Kenneth Walker III', ['Kenneth Walker III', 'Kyren Williams'])).toBe('K. Walker III');
  });
});
