/**
 * Checks every election's county sums against official statewide totals and decides which may be labeled certified.
 * Tolerance is the project's certified one (MASTER_PLAN §6). It is never widened.
 */
import { margin } from '../../src/domain/metrics.ts';
import { allowed, sumColumn, TOL_CERTIFIED_TIER2 } from '../validate.ts';
import { partyInfo } from '../normalize.ts';
import { SOURCE_NAMES, type ElectionData, type PartyVotes, type Series } from './load.ts';

export interface Check {
  election: string;
  scope: 'state' | 'national';
  measure: string;
  dataset: number;
  official: number;
  difference: number;
  /** Largest difference allowed; null when the line is reported and not enforced. */
  limit: number | null;
  result: 'pass' | 'fail' | 'reported';
  officialSource: string;
}

export type Status = 'certified' | 'unofficial';

export interface Verification {
  checks: Check[];
  status: Map<string, Status>;
}

/** Statewide D, R and all votes from the county columns. */
export function countySums(e: ElectionData): PartyVotes {
  const side = (group: 'D' | 'R') =>
    e.race.candidates.reduce((s, c, i) => (partyInfo(c.party).group === group ? s + sumColumn(e.race.votes[i]!) : s), 0);
  return { dem: side('D'), rep: side('R'), total: sumColumn(e.race.total_votes) };
}

const twoParty = (v: PartyVotes) => margin({ d: v.dem, r: v.rep, t: v.total, hasD: true, hasR: true }, 'two_party').value!;

const MEASURES = [['dem', 'Democratic votes'], ['rep', 'Republican votes'], ['total', 'all votes']] as const;

export function verifySeries(series: Series): Verification {
  const checks: Check[] = [];
  const status = new Map<string, Status>();
  for (const e of series.elections) {
    const { id, certification, source, official } = e.config;
    const sums = countySums(e);
    // The same office publishes county and statewide figures for a state results source, so they must be identical.
    const sameOffice = source === 'ga-sos' && official === 'ga-sos';
    let identical = true;
    let passed = true;
    for (const [key, measure] of MEASURES) {
      const difference = sums[key] - e.official[key];
      identical &&= difference === 0;
      const limit = key === 'total' ? null : allowed(e.official[key], TOL_CERTIFIED_TIER2);
      const result = limit === null ? 'reported' : Math.abs(difference) <= limit ? 'pass' : 'fail';
      passed &&= result !== 'fail';
      checks.push({ election: id, scope: 'state', measure, dataset: sums[key], official: e.official[key], difference, limit, result, officialSource: SOURCE_NAMES[official] });
    }
    const dated = !sameOffice || certification?.date === e.asOf;
    status.set(id, certification !== undefined && passed && (!sameOffice || (identical && dated)) ? 'certified' : 'unofficial');
    if (e.national !== null) {
      const { dataset, official: published } = e.national;
      for (const [key, measure] of MEASURES.slice(0, 2)) {
        checks.push({ election: id, scope: 'national', measure, dataset: dataset[key], official: published[key], difference: dataset[key] - published[key], limit: null, result: 'reported', officialSource: SOURCE_NAMES.fec });
      }
      const [a, b] = [twoParty(dataset), twoParty(published)];
      checks.push({ election: id, scope: 'national', measure: 'two-party margin, points', dataset: a, official: b, difference: a - b, limit: null, result: 'reported', officialSource: SOURCE_NAMES.fec });
    }
  }
  return { checks, status };
}

/** Throws, listing every line over its limit. */
export function assertVerified(v: Verification): void {
  const bad = v.checks.filter((c) => c.result === 'fail');
  if (bad.length > 0) {
    throw new Error(
      `Statewide check FAILED:\n${bad.map((c) => `  ${c.election} ${c.measure}: counties ${c.dataset}, official ${c.official}, difference ${c.difference}, limit ${c.limit}`).join('\n')}`,
    );
  }
}
