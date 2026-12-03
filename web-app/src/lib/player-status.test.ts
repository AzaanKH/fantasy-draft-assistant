import { describe, expect, it } from 'vitest';
import { formatAdp, formatBye } from './player-status';

describe('formatBye', () => {
  it('shows the week, or a dash for the catalog\'s unknown bye (0)', () => {
    expect(formatBye(8)).toBe('8');
    expect(formatBye(0)).toBe('—');
    expect(formatBye(Number.NaN)).toBe('—');
  });
});

describe('formatAdp', () => {
  it('rounds late ADP with a thousands separator and keeps early ADP to one decimal', () => {
    expect(formatAdp(9.66)).toBe('9.7');
    expect(formatAdp(206.4)).toBe('206');
    expect(formatAdp(1180.2)).toBe('1,180');
    expect(formatAdp(null)).toBe('—');
  });
});
