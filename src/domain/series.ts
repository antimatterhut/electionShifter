/**
 * Math of the swing-map series (plantwo.md, "Definitions"). Margins are two-party points, positive for a
 * Democratic lead; every change is later minus earlier; regions sum votes before any percentage.
 */
import { margin, marginSwing, rawMargin, rawShift, turnoutChange } from './metrics.ts';
import type { MetricResult, Totals } from './types.ts';

/** A metric that must exist: every county of a checked series has votes for both parties. */
function value(r: MetricResult, what: string): number {
  if (r.value === null) throw new Error(`${what} is not available: ${r.reason}`);
  return r.value;
}

/** 100 × (D − R) / (D + R). */
export const twoPartyMargin = (t: Totals): number => value(margin(t, 'two_party'), 'two-party margin');

/** Raw margin D − R in votes. */
export const netVotes = (t: Totals): number => value(rawMargin(t), 'raw margin');

/** margin(later) − margin(earlier), two-party points. */
export const swing = (earlier: Totals, later: Totals): number => value(marginSwing(earlier, later, 'two_party'), 'swing');

/** (D − R) later − (D − R) earlier, votes. */
export const netVoteChange = (earlier: Totals, later: Totals): number => value(rawShift(earlier, later), 'net-vote change');

/** A county's swing relative to a baseline swing (national, or the state's own). */
export const trend = (countySwing: number, baselineSwing: number): number => countySwing - baselineSwing;

/** `part` as a percentage of `whole`. */
export function share(part: number, whole: number): number {
  if (!(whole > 0)) throw new Error('share of zero votes');
  return (part / whole) * 100;
}

/** Change in votes cast, percent: later / earlier − 1. */
export const growthPct = (earlier: Totals, later: Totals): number => value(turnoutChange(earlier, later).pct, 'growth');

/** Votes cast later as a percentage of votes cast earlier. */
export const retentionPct = (earlier: Totals, later: Totals): number => share(later.t, earlier.t);

export type Winner = 'D' | 'R' | 'tie';

export const winner = (t: Totals): Winner => (t.d > t.r ? 'D' : t.r > t.d ? 'R' : 'tie');

export interface Flip {
  /** Position in the history of the election at which the winner changed. */
  at: number;
  from: Winner;
  to: Winner;
}

/** Changes of winner between consecutive elections. A tie has no winner, so it neither flips nor resets one. */
export function flips(history: readonly Winner[]): Flip[] {
  const out: Flip[] = [];
  let held: Winner | null = null;
  history.forEach((w, at) => {
    if (w === 'tie') return;
    if (held !== null && w !== held) out.push({ at, from: held, to: w });
    held = w;
  });
  return out;
}

/** Percent change of a count, for example population. */
export function percentChange(earlier: number, later: number): number {
  if (!(earlier > 0)) throw new Error('percent change from zero');
  return ((later - earlier) / earlier) * 100;
}

export type TrendBaseline = 'national' | 'state' | 'midterm_national';

/**
 * Which baseline a pair's trend uses. A pair ending in a midterm has no national presidential figure, so it is
 * state-relative unless the series supplies a sourced national figure for the midterm.
 */
export function baselineFor(laterIsMidterm: boolean, midtermChoice: 'state' | 'midterm_national'): TrendBaseline {
  return laterIsMidterm ? midtermChoice : 'national';
}
