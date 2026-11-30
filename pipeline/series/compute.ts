/** County and region figures of a loaded series, shared by the tables and the images. Votes are summed before any percentage. */
import { aggregateUnits } from '../../src/domain/aggregate.ts';
import {
  baselineFor, flips, netVoteChange, netVotes, share, swing, trend, twoPartyMargin, winner, type Flip, type TrendBaseline, type Winner,
} from '../../src/domain/series.ts';
import type { Totals } from '../../src/domain/types.ts';
import type { ElectionData, Series } from './load.ts';

export function election(series: Series, id: string): ElectionData {
  const e = series.elections.find((x) => x.config.id === id);
  if (e === undefined) throw new Error(`No election "${id}" in the series`);
  return e;
}

/** Summed D, R and all votes over some counties; every one of them must have data. */
export function totals(e: ElectionData, fips: readonly string[]): Totals {
  const a = aggregateUnits(e.race, fips);
  if (a.totals === null || a.missing.length > 0) throw new Error(`${e.config.id}: no data for ${a.missing.join(', ') || 'any county'}`);
  return a.totals;
}

export const allCounties = (series: Series) => series.counties.map((c) => c.fips);

export const stateTotals = (series: Series, id: string) => totals(election(series, id), allCounties(series));

/** Votes that went to neither major party, write-ins included. */
export const otherVotes = (t: Totals): number => t.t - t.d - t.r;

const national = (e: ElectionData): Totals => {
  if (e.national === null) throw new Error(`${e.config.id}: no national presidential total`);
  const n = e.national.dataset;
  return { d: n.dem, r: n.rep, t: n.total, hasD: true, hasR: true };
};

export interface Baseline {
  kind: TrendBaseline;
  /** The swing that county swings are compared with, points. */
  swing: number;
}

/** The trend baseline of a pair. `choice` overrides the series' setting for pairs ending in a midterm. */
export function baseline(series: Series, from: string, to: string, choice = series.config.midterm_trend): Baseline {
  const earlier = election(series, from);
  const later = election(series, to);
  const kind = baselineFor(later.config.midterm === true, choice);
  if (kind === 'national') return { kind, swing: swing(national(earlier), national(later)) };
  if (kind === 'state') return { kind, swing: swing(stateTotals(series, from), stateTotals(series, to)) };
  const figure = series.config.midterm_national;
  if (figure === undefined || figure.election !== to) {
    throw new Error(`No sourced national figure for ${to}; use the state-relative trend, or add "midterm_national" with its source`);
  }
  return { kind, swing: figure.margin_points - twoPartyMargin(national(earlier)) };
}

export interface PairRow {
  fips: string;
  name: string;
  marginFrom: number;
  marginTo: number;
  swing: number;
  netFrom: number;
  netTo: number;
  netChange: number;
  trend: number;
  votesFrom: number;
  votesTo: number;
}

export function pairRows(series: Series, from: string, to: string, base = baseline(series, from, to)): PairRow[] {
  const a = election(series, from);
  const b = election(series, to);
  return series.counties.map(({ fips, name }) => {
    const x = totals(a, [fips]);
    const y = totals(b, [fips]);
    const s = swing(x, y);
    return {
      fips, name,
      marginFrom: twoPartyMargin(x), marginTo: twoPartyMargin(y), swing: s,
      netFrom: netVotes(x), netTo: netVotes(y), netChange: netVoteChange(x, y),
      trend: trend(s, base.swing),
      votesFrom: x.t, votesTo: y.t,
    };
  });
}

export interface RegionRow {
  region: string;
  label: string;
  counties: number;
  totals: Totals;
  /** Share of the votes cast statewide, percent. */
  share: number;
}

/** Each region's summed votes in one election. */
export function regionRows(series: Series, id: string, regions: readonly { id: string; label: string; counties: string[] }[]): RegionRow[] {
  const e = election(series, id);
  const state = stateTotals(series, id);
  return regions.map((r) => {
    const t = totals(e, r.counties);
    return { region: r.id, label: r.label, counties: r.counties.length, totals: t, share: share(t.t, state.t) };
  });
}

/** A metro area and the rest of the state. */
export function metroSplit(series: Series, metroId: string) {
  const metro = series.metros[metroId];
  if (metro === undefined) throw new Error(`No metro "${metroId}" in the series`);
  const rest = allCounties(series).filter((f) => !metro.counties.includes(f));
  return [
    { id: metroId, label: metro.label, counties: metro.counties },
    { id: 'rest', label: 'Rest of state', counties: rest },
  ];
}

export interface CountyHistory {
  fips: string;
  name: string;
  winners: Winner[];
  flips: Flip[];
}

export function histories(series: Series): CountyHistory[] {
  return series.counties.map(({ fips, name }) => {
    const winners = series.elections.map((e) => winner(totals(e, [fips])));
    return { fips, name, winners, flips: flips(winners) };
  });
}

/** Counties that swung Republican between two elections. */
export const counterCurrent = (series: Series, from: string, to: string): PairRow[] =>
  pairRows(series, from, to).filter((r) => r.swing < 0);
