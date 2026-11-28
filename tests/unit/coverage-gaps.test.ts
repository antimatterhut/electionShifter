import { describe, expect, it } from 'vitest';
import { missingResults } from '../../src/domain/coverage.ts';

const row = (year: number, state_po: string, office: string, state: string, note: string) => ({ year, state_po, office, state, note });
const coverage = [
  row(2024, 'AA', 'president', 'ok', ''),
  row(2024, 'AA', 'lt-governor', 'partial', 'one county missing'),
  row(2024, 'AA', 'us-senate', 'partial', 'does not match'),
  row(2026, 'AA', 'all', 'partial', 'summary reason'),
  row(2026, 'AA', 'auditor', 'partial', 'auditor reason'),
  row(2026, 'BB', 'all', 'pending', 'not published'),
];

describe('missingResults', () => {
  it('lists only what is not shown for the state, newest year first, with readable office names', () => {
    expect(missingResults(coverage, 'AA').items.map((i) => [i.label, i.reason])).toEqual([
      ['2026 statewide races', 'summary reason'],
      ['2026 Auditor', 'auditor reason'],
      ['2024 Lt. Governor', 'one county missing'],
      ['2024 U.S. Senate', 'does not match'],
    ]);
  });

  it('names the offices in the one-line summary, and a whole year only when no office is named', () => {
    expect(missingResults(coverage, 'AA').summary).toBe('2026 Auditor; 2024 Lt. Governor, U.S. Senate');
    expect(missingResults(coverage, 'BB').summary).toBe('2026 statewide races');
  });

  it('is empty for a state with nothing missing', () => {
    expect(missingResults(coverage, 'CC')).toEqual({ items: [], summary: '' });
  });
});
