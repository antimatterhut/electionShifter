import { describe, expect, it } from 'vitest';
import { checkConfig, type SeriesConfig } from '../../pipeline/series/config.ts';
import {
  baselineFor, flips, growthPct, netVoteChange, netVotes, percentChange, retentionPct, share, swing, trend, twoPartyMargin, winner,
} from '../../src/domain/series.ts';
import type { Totals } from '../../src/domain/types.ts';

// Made-up counts. D + R is 100 or 200 so each expected figure can be read off.
const t = (d: number, r: number, total = d + r): Totals => ({ d, r, t: total, hasD: true, hasR: true });

describe('series math', () => {
  it('measures margins on the two-party vote, ignoring other votes', () => {
    expect(twoPartyMargin(t(60, 40, 125))).toBe(20);
    expect(netVotes(t(60, 40, 125))).toBe(20);
  });

  it('takes every change as later minus earlier', () => {
    const earlier = t(40, 60);
    const later = t(110, 90);
    expect(swing(earlier, later)).toBe(30); // +10 minus -20
    expect(netVoteChange(earlier, later)).toBe(40); // +20 minus -20
    expect(growthPct(earlier, later)).toBe(100); // 200 votes against 100
    expect(retentionPct(later, earlier)).toBe(50);
  });

  it('subtracts a baseline swing to get the trend', () => {
    expect(trend(30, 12.5)).toBe(17.5);
    expect(trend(-4, -6)).toBe(2);
  });

  it('uses the national baseline for presidential pairs and the chosen one for midterm pairs', () => {
    expect(baselineFor(false, 'state')).toBe('national');
    expect(baselineFor(true, 'state')).toBe('state');
    expect(baselineFor(true, 'midterm_national')).toBe('midterm_national');
  });

  it('computes shares and percent changes, and refuses a zero base', () => {
    expect(share(1, 8)).toBe(12.5);
    expect(percentChange(200, 150)).toBe(-25);
    expect(() => share(1, 0)).toThrow();
    expect(() => percentChange(0, 5)).toThrow();
  });

  it('names a winner, or a tie', () => {
    expect([winner(t(2, 1)), winner(t(1, 2)), winner(t(2, 2))]).toEqual(['D', 'R', 'tie']);
  });

  it('counts a flip each time the winner changes, looking past a tie', () => {
    expect(flips(['D', 'D', 'R', 'R', 'D'])).toEqual([{ at: 2, from: 'D', to: 'R' }, { at: 4, from: 'R', to: 'D' }]);
    expect(flips(['R', 'tie', 'R'])).toEqual([]);
    expect(flips(['R', 'tie', 'D'])).toEqual([{ at: 2, from: 'R', to: 'D' }]);
    expect(flips(['tie', 'D'])).toEqual([]);
  });
});

describe('series configuration', () => {
  const base = (): SeriesConfig => ({
    state: 'XX', slug: 'sample', name: 'Sample',
    elections: [
      { id: 'a', year: 2000, office: 'president', label: 'A', source: 'medsl-countypres', official: 'fec' },
      { id: 'b', year: 2004, office: 'president', label: 'B', source: 'medsl-countypres', official: 'fec' },
    ],
    pairs: [['a', 'b']],
    midterm_trend: 'state',
  });
  const counties = ['99001', '99003'];

  it('accepts a series with no metro areas, rings or highlights', () => {
    expect(checkConfig(base(), counties).state).toBe('XX');
  });

  it.each<[string, (c: SeriesConfig) => void, RegExp]>([
    ['a pair running backwards', (c) => (c.pairs = [['b', 'a']]), /not earlier to later/],
    ['an unknown election', (c) => (c.pairs = [['a', 'z']]), /unknown election/],
    ['elections out of order', (c) => c.elections.reverse(), /oldest first/],
    ['a county of another state', (c) => (c.highlights = ['98001']), /not a county/],
    ['a county listed twice', (c) => (c.highlights = ['99001', '99001']), /twice/],
    ['a county list with no address', (c) => (c.metros = { m: { label: 'M', counties: ['99001'] } }), /source_url/],
    ['a metro defined two ways', (c) => (c.metros = { m: { label: 'M', cbsa: '1', counties: ['99001'], source_url: 'https://x' } }), /either/],
    ['rings without their metro', (c) => (c.rings = { metro: 'm', groups: [] }), /unknown metro/],
  ])('refuses %s', (_, change, message) => {
    const c = base();
    change(c);
    expect(() => checkConfig(c, counties)).toThrow(message);
  });
});
