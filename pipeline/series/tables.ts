/** The series as CSV tables. Output is deterministic: fixed order, fixed decimals, no timestamps. */
import { netVotes, percentChange, share, twoPartyMargin, winner } from '../../src/domain/series.ts';
import { verifySeries, type Verification } from './check.ts';
import { allCounties, baseline, histories, metroSplit, otherVotes, pairRows, regionRows, totals } from './compute.ts';
import type { Series } from './load.ts';

type Value = string | number;

const cell = (v: Value) => {
  const s = typeof v === 'number' ? String(Number.isInteger(v) ? v : Number(v.toFixed(6))) : v;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const csv = (header: string[], rows: Value[][]): string => [header, ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';

function countyResults(series: Series, v: Verification): string {
  const rows = series.elections.flatMap((e) =>
    series.counties.map(({ fips, name }) => {
      const t = totals(e, [fips]);
      return [e.config.id, e.config.year, v.status.get(e.config.id)!, fips, name, t.d, t.r, otherVotes(t), t.t, netVotes(t), twoPartyMargin(t), winner(t)];
    }),
  );
  return csv(['election', 'year', 'status', 'fips', 'county', 'dem', 'rep', 'other', 'total', 'net_dem', 'margin_two_party', 'winner'], rows);
}

function pairs(series: Series): string {
  const metro = series.config.default_metro === undefined ? null : new Set(series.metros[series.config.default_metro]!.counties);
  const rows = series.config.pairs.flatMap(([from, to]) => {
    const base = baseline(series, from, to);
    return pairRows(series, from, to, base).map((r) => [
      from, to, r.fips, r.name, metro === null ? '' : metro.has(r.fips) ? 'metro' : 'rest',
      r.marginFrom, r.marginTo, r.swing, base.kind, base.swing, r.trend, r.netFrom, r.netTo, r.netChange, r.votesFrom, r.votesTo,
    ]);
  });
  return csv(
    ['from', 'to', 'fips', 'county', 'area', 'margin_from', 'margin_to', 'swing', 'baseline', 'baseline_swing', 'trend', 'net_from', 'net_to', 'net_change', 'votes_from', 'votes_to'],
    rows,
  );
}

function verification(v: Verification): string {
  return csv(
    ['election', 'scope', 'measure', 'dataset', 'official', 'difference', 'difference_pct', 'limit', 'result', 'official_source', 'status'],
    v.checks.map((c) => [
      c.election, c.scope, c.measure, c.dataset, c.official, c.difference,
      c.measure.includes('margin') ? '' : share(c.difference, c.official), c.limit ?? '', c.result, c.officialSource,
      c.scope === 'state' ? v.status.get(c.election)! : '',
    ]),
  );
}

/** Votes and shares of each metro definition, the rest of the state, and the rings, in every election. */
function regionShares(series: Series): string {
  const sets: { definition: string; regions: { id: string; label: string; counties: string[] }[] }[] = Object.keys(series.metros).map(
    (id) => ({ definition: id, regions: metroSplit(series, id) }),
  );
  if (series.rings.length > 0) {
    const metro = series.metros[series.config.rings!.metro]!;
    sets.push({ definition: 'rings', regions: [...series.rings, { id: 'rest', label: 'Rest of state', counties: allCounties(series).filter((f) => !metro.counties.includes(f)) }] });
  }
  const rows = series.elections.flatMap((e) =>
    sets.flatMap((s) =>
      regionRows(series, e.config.id, s.regions).map((r) => [
        e.config.id, s.definition, r.region, r.label, r.counties, r.totals.d, r.totals.r, r.totals.t, netVotes(r.totals), twoPartyMargin(r.totals), r.share,
      ]),
    ),
  );
  return csv(['election', 'definition', 'region', 'label', 'counties', 'dem', 'rep', 'total', 'net_dem', 'margin_two_party', 'share_of_state_votes'], rows);
}

function flipTable(series: Series): string {
  const ids = series.elections.map((e) => e.config.id);
  const rows = histories(series).map((h) => {
    const first = h.winners[0]!;
    const last = h.winners[h.winners.length - 1]!;
    return [
      h.fips, h.name, ...h.winners, h.flips.length,
      h.flips.map((f) => `${ids[f.at]} ${f.from}>${f.to}`).join('; '),
      h.flips.length === 0 ? '' : first === last ? 'yes' : 'no',
    ];
  });
  return csv(['fips', 'county', ...ids.map((i) => `winner_${i}`), 'flips', 'flipped_at', 'back_to_first_winner'], rows);
}

function survey(series: Series): string {
  return csv(
    ['fips', 'county', 'population_start', 'population_end', 'population_growth_pct', 'adults_25_plus', 'bachelors_or_higher', 'degree_share_pct'],
    series.counties.map(({ fips, name }) => {
      const s = series.survey!.get(fips)!;
      return [fips, name, s.populationStart, s.populationEnd, percentChange(s.populationStart, s.populationEnd), s.adults, s.degreeHolders, share(s.degreeHolders, s.adults)];
    }),
  );
}

/** File name to content. */
export function buildTables(series: Series, v: Verification = verifySeries(series)): Map<string, string> {
  const out = new Map<string, string>([
    ['county_results.csv', countyResults(series, v)],
    ['pairs.csv', pairs(series)],
    ['verification.csv', verification(v)],
    ['flips.csv', flipTable(series)],
  ]);
  if (Object.keys(series.metros).length > 0) out.set('metro_share.csv', regionShares(series));
  if (series.survey !== null) out.set('survey.csv', survey(series));
  return out;
}
