import { describe, expect, it } from 'vitest';
import { getWhyNow, type WhyNowFacts } from './why-now';

const base: WhyNowFacts = { position: 'TE', nextPickLabel: '3.05', teams: { total: 4, needing: 3 } };

describe('getWhyNow', () => {
  it('leads with how many teams before your next pick still need the position', () => {
    expect(getWhyNow(base)).toBe('Three of the four teams picking before 3.05 still need a starting TE.');
  });

  it('words the demand for one team, every team and a large count', () => {
    expect(getWhyNow({ ...base, teams: { total: 1, needing: 1 } })).toBe('The one team picking before 3.05 still needs a starting TE.');
    expect(getWhyNow({ ...base, teams: { total: 5, needing: 5 } })).toBe('All five teams picking before 3.05 still need a starting TE.');
    expect(getWhyNow({ ...base, teams: { total: 13, needing: 2 } })).toBe('Two of the 13 teams picking before 3.05 still need a starting TE.');
  });

  it('says nothing without a true fact', () => {
    expect(getWhyNow({ ...base, teams: { total: 4, needing: 0 } })).toBeNull();
    expect(getWhyNow({ ...base, teams: undefined })).toBeNull();
    expect(getWhyNow({ ...base, nextPickLabel: null })).toBeNull();
  });

  it('adds the tier only when the caller passes it', () => {
    expect(getWhyNow({ ...base, tier: { tier: 1, remaining: 1 } })).toBe('Three of the four teams picking before 3.05 still need a starting TE. Last TE in Tier 1.');
    expect(getWhyNow({ ...base, teams: undefined, tier: { tier: 2, remaining: 3 } })).toBe('Only three TEs left in Tier 2.');
    expect(getWhyNow({ ...base, teams: undefined, tier: { tier: 2, remaining: 0 } })).toBeNull();
  });
});
