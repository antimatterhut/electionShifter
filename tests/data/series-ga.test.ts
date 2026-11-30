import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { assertVerified, countySums, verifySeries } from '../../pipeline/series/check.ts';
import { allCounties, baseline, counterCurrent, histories, metroSplit, pairRows, regionRows, stateTotals, totals, election } from '../../pipeline/series/compute.ts';
import { loadSeries } from '../../pipeline/series/load.ts';
import { buildTables } from '../../pipeline/series/tables.ts';
import { swing, twoPartyMargin } from '../../src/domain/series.ts';

const root = process.cwd();
const series = loadSeries(root, 'GA');
const verification = verifySeries(series);
const IDS = ['2008P', '2012P', '2016P', '2020P', '2024P', '2026S'];
const fips = allCounties(series);

// ---------------------------------------------------------------------------------------------------------------
// An independent recount straight from the raw files, using neither the pipeline's adapters nor its aggregation.
interface Count { d: number; r: number; t: number }
const countyRows = parse(readFileSync(join(root, 'data/raw/medsl-countypres/2026-11-27/countypres_2000-2024.tab'), 'utf8'), {
  columns: true, delimiter: '\t', relax_quotes: true,
}) as Record<string, string>[];
const NOT_VOTES = new Set(['TOTAL VOTES CAST', 'UNDERVOTES', 'OVERVOTES', 'SPOILED']);

/** Per county (or any key): for each candidate and party, the TOTAL line if there is one, otherwise every line. */
function presidential(year: number, state: string | null): Map<string, Count> {
  const cells = new Map<string, { key: string; party: string; modes: [string, number][] }>();
  for (const r of countyRows) {
    if (r.year !== String(year) || (state !== null && r.state_po !== state) || NOT_VOTES.has(r.candidate!)) continue;
    const key = state === null ? 'all' : r.county_fips!.padStart(5, '0');
    const id = [r.state_po, r.county_fips, r.county_name, r.candidate, r.party].join('|');
    const cell = cells.get(id) ?? { key, party: r.party!, modes: [] };
    cell.modes.push([r.mode!, Number(r.candidatevotes || 0)]);
    cells.set(id, cell);
  }
  const out = new Map<string, Count>();
  for (const c of cells.values()) {
    const total = c.modes.filter(([m]) => m === 'TOTAL');
    const votes = (total.length > 0 ? total : c.modes).reduce((s, [, v]) => s + v, 0);
    const sum = out.get(c.key) ?? { d: 0, r: 0, t: 0 };
    if (c.party === 'DEMOCRAT') sum.d += votes;
    if (c.party === 'REPUBLICAN') sum.r += votes;
    sum.t += votes;
    out.set(c.key, sum);
  }
  return out;
}

function senate2026(): Map<string, Count> {
  const dir = join(root, 'data/raw/ga-sos/2026-11-30');
  const names = new Map(series.counties.map((c) => [`${c.name} County`, c.fips]));
  const out = new Map<string, Count>();
  for (const f of readdirSync(dir).filter((n) => n.startsWith('2026-') && n.endsWith('-county-ga.json.gz'))) {
    const j = JSON.parse(gunzipSync(readFileSync(join(dir, f))).toString('utf8'));
    const contest = j.ballotItems.find((b: { name: { text: string }[] }) => b.name[0]!.text.startsWith('US Senate'));
    // The party tag in the candidate's name, not the party field: counties fill that field inconsistently.
    const votes = (party: string) =>
      contest.summaryResults.ballotOptions
        .filter((o: { name: { text: string }[] }) => o.name[0]!.text.toUpperCase().includes(`(${party.toUpperCase()})`))
        .reduce((s: number, o: { voteCount: number }) => s + o.voteCount, 0);
    out.set(names.get(j.jurisdiction.name[0].text)!, { d: votes('Dem'), r: votes('Rep'), t: contest.voteTotal });
  }
  return out;
}

describe('Georgia series: joins', () => {
  it('has the six elections over the same 159 counties', () => {
    expect(series.elections.map((e) => e.config.id)).toEqual(IDS);
    expect(fips).toHaveLength(159);
    expect(new Set(fips).size).toBe(159);
  });

  it.each(IDS)('%s: every county once, with no missing value', (id) => {
    const { race } = election(series, id);
    expect(race.units).toEqual(fips);
    expect([...race.votes, race.other_votes, race.total_votes].flat().filter((v) => v === null)).toEqual([]);
  });

  it.each(IDS)('%s: Democratic, Republican and all votes equal a recount from the raw files, county by county', (id) => {
    const e = election(series, id);
    const recount = e.config.source === 'ga-sos' ? senate2026() : presidential(e.config.year, 'GA');
    expect(recount.size).toBe(159);
    for (const f of fips) {
      const { d, r, t } = totals(e, [f]);
      expect({ d, r, t }, f).toEqual(recount.get(f));
    }
  });
});

describe('Georgia series: parties', () => {
  it.each(IDS)('%s: exactly one Democrat and one Republican, whatever a county calls the party', (id) => {
    const groups = election(series, id).race.candidates.map((c) => c.group);
    expect(groups.filter((g) => g === 'D')).toHaveLength(1);
    expect(groups.filter((g) => g === 'R')).toHaveLength(1);
  });
});

describe('Georgia series: statewide totals', () => {
  // County sums minus the official total: [Democratic, Republican, all votes].
  const differences: Record<string, [number, number, number]> = {
    '2008P': [14, -15, 792],
    '2012P': [0, 0, 0],
    '2016P': [0, 0, -21],
    '2020P': [874, -17, -1478],
    '2024P': [0, 0, -858],
    '2026S': [0, 0, 0],
  };

  it.each(IDS)('%s: differs from the official total by exactly the recorded amounts, within tolerance', (id) => {
    const lines = verification.checks.filter((c) => c.election === id && c.scope === 'state');
    expect(lines.map((c) => c.difference)).toEqual(differences[id]);
    expect(lines.map((c) => c.result)).toEqual(['pass', 'pass', 'reported']);
    const sums = countySums(election(series, id));
    expect([sums.dem - lines[0]!.official, sums.rep - lines[1]!.official]).toEqual(differences[id]!.slice(0, 2));
  });

  it('passes, and labels every election certified', () => {
    expect(() => assertVerified(verification)).not.toThrow();
    expect([...verification.status.values()]).toEqual(IDS.map(() => 'certified'));
  });

  it('fails an election whose counties miss the official total by more than the tolerance', () => {
    const changed = structuredClone(series);
    changed.elections[4]!.official.dem += 2000; // the limit is 0.05% of 2.5 million, about 1,274
    const v = verifySeries(changed);
    expect(v.status.get('2024P')).toBe('unofficial');
    expect(() => assertVerified(v)).toThrow(/2024P Democratic votes/);
  });

  it('does not call state-office figures certified unless counties equal the statewide figure exactly', () => {
    const changed = structuredClone(series);
    changed.elections[5]!.official.rep += 1;
    const v = verifySeries(changed);
    expect(v.status.get('2026S')).toBe('unofficial');
    expect(() => assertVerified(v)).not.toThrow(); // one vote is inside the tolerance
  });

  it('does not call an election certified without a recorded certification', () => {
    const changed = structuredClone(series);
    delete changed.elections[0]!.config.certification;
    expect(verifySeries(changed).status.get('2008P')).toBe('unofficial');
  });

  it('records the national two-party margins against the federal ones', () => {
    const margins = verification.checks.filter((c) => c.scope === 'national' && c.measure.startsWith('two-party'));
    expect(margins.map((c) => c.dataset.toFixed(2))).toEqual(['7.36', '4.02', '2.22', '4.53', '-1.50']);
    expect(margins.map((c) => c.official.toFixed(2))).toEqual(['7.38', '3.93', '2.23', '4.54', '-1.50']);
    for (const [i, year] of [2008, 2012, 2016, 2020, 2024].entries()) {
      const n = presidential(year, null).get('all')!;
      expect(margins[i]!.dataset).toBeCloseTo((100 * (n.d - n.r)) / (n.d + n.r), 10);
    }
  });
});

describe('Georgia series: hand-computed counties', () => {
  // Votes copied from the raw rows: [Democratic, Republican].
  const GWINNETT = '13135';
  const WASHINGTON = '13303';
  const TALIAFERRO = '13265';
  const raw = {
    [GWINNETT]: { '2012P': [132509, 159855], '2024P': [242507, 173041], '2026S': [245347, 98761] },
    [WASHINGTON]: { '2012P': [4714, 4035], '2024P': [4643, 4824], '2026S': [4261, 3626] },
    [TALIAFERRO]: { '2012P': [636, 323], '2024P': [507, 375], '2026S': [493, 306] },
  } as const;
  const m = ([d, r]: readonly [number, number]) => (100 * (d - r)) / (d + r);
  // National two-party totals of the county file (checked by the recount above); state totals from the official pages.
  const national = { '2012P': [65753019, 60666387], '2024P': [75012514, 77302467] } as const;
  const state = { '2024P': [2548017, 2663117], '2026S': [2469059, 1713673] } as const;

  it.each(Object.keys(raw))('%s: margin, swing and both trends', (county) => {
    const v = raw[county as keyof typeof raw];
    const nationalSwing = m(national['2024P']) - m(national['2012P']);
    const first = pairRows(series, '2012P', '2024P').find((r) => r.fips === county)!;
    expect(first.marginFrom).toBeCloseTo(m(v['2012P']), 10);
    expect(first.marginTo).toBeCloseTo(m(v['2024P']), 10);
    expect(first.swing).toBeCloseTo(m(v['2024P']) - m(v['2012P']), 10);
    expect(first.trend).toBeCloseTo(m(v['2024P']) - m(v['2012P']) - nationalSwing, 10);
    expect(first.netChange).toBe(v['2024P'][0] - v['2024P'][1] - (v['2012P'][0] - v['2012P'][1]));

    const stateSwing = m(state['2026S']) - m(state['2024P']);
    const second = pairRows(series, '2024P', '2026S').find((r) => r.fips === county)!;
    expect(second.swing).toBeCloseTo(m(v['2026S']) - m(v['2024P']), 10);
    expect(second.trend).toBeCloseTo(m(v['2026S']) - m(v['2024P']) - stateSwing, 10);
  });

  it('rounds to the figures worked out on paper', () => {
    // Gwinnett: -27346 / 292364 = -9.353%; 69466 / 415548 = +16.717%; swing +26.070.
    const g = pairRows(series, '2012P', '2024P').find((r) => r.fips === GWINNETT)!;
    expect([g.marginFrom, g.marginTo, g.swing].map((x) => x.toFixed(3))).toEqual(['-9.353', '16.717', '26.070']);
    expect(g.netChange).toBe(96812);
  });

  it('uses the state swing for pairs ending in the midterm and the national swing otherwise', () => {
    expect(baseline(series, '2024P', '2026S').kind).toBe('state');
    expect(baseline(series, '2008P', '2026S').kind).toBe('state');
    expect(baseline(series, '2012P', '2024P').kind).toBe('national');
  });

  it('has no national midterm figure to offer until one is supplied with its source', () => {
    expect(() => baseline(series, '2024P', '2026S', 'midterm_national')).toThrow(/No sourced national figure/);
    const supplied = structuredClone(series);
    supplied.config.midterm_national = { election: '2026S', margin_points: 5, source_url: 'https://example.org/made-up' };
    expect(baseline(supplied, '2024P', '2026S', 'midterm_national').swing).toBeCloseTo(5 - m(national['2024P']), 10);
  });

  it('finds a county that flipped twice', () => {
    const h = histories(series).find((x) => x.fips === WASHINGTON)!;
    expect(h.winners).toEqual(['D', 'D', 'D', 'D', 'R', 'D']);
    expect(h.flips).toEqual([{ at: 4, from: 'D', to: 'R' }, { at: 5, from: 'R', to: 'D' }]);
    const all = histories(series);
    expect([all.filter((x) => x.flips.length > 0).length, all.filter((x) => x.flips.length > 1).length]).toEqual([18, 9]);
  });

  it('sums votes for a group instead of averaging percentages', () => {
    const e = election(series, '2026S');
    const group = twoPartyMargin(totals(e, [WASHINGTON, TALIAFERRO]));
    expect(group).toBeCloseTo(m([4261 + 493, 3626 + 306]), 10);
    expect(group.toFixed(2)).toBe('9.46');
    expect(((m(raw[WASHINGTON]['2026S']) + m(raw[TALIAFERRO]['2026S'])) / 2).toFixed(2)).toBe('15.73');
  });

  it('counts the counties that swung Republican from 2012 to 2024', () => {
    const set = counterCurrent(series, '2012P', '2024P');
    expect(set).toHaveLength(121);
    expect(set.every((r) => r.marginTo < r.marginFrom)).toBe(true);
    expect(set.map((r) => r.fips)).not.toContain(GWINNETT);
  });
});

describe('Georgia series: regions', () => {
  it('has the 29-county metro, the 11-county region and rings of 3, 5 and 21 that cover the metro once', () => {
    expect(series.metros.msa29!.counties).toHaveLength(29);
    expect(series.metros.arc11!.counties).toHaveLength(11);
    expect(series.rings.map((r) => r.counties.length)).toEqual([3, 5, 21]);
    expect(series.rings.flatMap((r) => r.counties).sort()).toEqual(series.metros.msa29!.counties);
    expect(series.metros.arc11!.counties.every((f) => series.metros.msa29!.counties.includes(f))).toBe(true);
  });

  it.each(IDS)('%s: regions add to the state exactly and their shares to 100%%', (id) => {
    const state = stateTotals(series, id);
    const rest = metroSplit(series, 'msa29')[1]!;
    for (const regions of [metroSplit(series, 'msa29'), metroSplit(series, 'arc11'), [...series.rings, rest]]) {
      const rows = regionRows(series, id, regions);
      for (const key of ['d', 'r', 't'] as const) expect(rows.reduce((s, r) => s + r.totals[key], 0)).toBe(state[key]);
      expect(Math.abs(rows.reduce((s, r) => s + r.share, 0) - 100)).toBeLessThan(1e-9);
      expect(rows.reduce((s, r) => s + r.counties, 0)).toBe(159);
    }
  });

  it('gives the same statewide swing from summed votes as from the two statewide margins', () => {
    for (const [from, to] of series.config.pairs) {
      const a = stateTotals(series, from);
      const b = stateTotals(series, to);
      expect(swing(a, b)).toBeCloseTo(twoPartyMargin(b) - twoPartyMargin(a), 10);
      // The vote-weighted county margins give the state margin back.
      const weighted = fips.reduce((s, f) => {
        const t = totals(election(series, to), [f]);
        return s + (twoPartyMargin(t) * (t.d + t.r)) / (b.d + b.r);
      }, 0);
      expect(weighted).toBeCloseTo(twoPartyMargin(b), 8);
    }
  });

  it('joins a survey figure to every county', () => {
    expect(series.survey!.size).toBe(159);
    const g = series.survey!.get('13135')!;
    expect(g.degreeHolders).toBeLessThan(g.adults);
    expect(g.populationEnd).toBeGreaterThan(g.populationStart);
  });
});

describe('Georgia series: tables', () => {
  const tables = buildTables(series, verification);

  it('writes the five tables and the survey table, one row per county where expected', () => {
    expect([...tables.keys()].sort()).toEqual(['county_results.csv', 'flips.csv', 'metro_share.csv', 'pairs.csv', 'survey.csv', 'verification.csv']);
    const rows = (name: string) => (parse(tables.get(name)!, { columns: true }) as unknown[]).length;
    expect(rows('county_results.csv')).toBe(6 * 159);
    expect(rows('pairs.csv')).toBe(7 * 159);
    expect(rows('flips.csv')).toBe(159);
    expect(rows('verification.csv')).toBe(6 * 3 + 5 * 3);
  });

  it('is byte-identical when the series is loaded and built again', () => {
    expect(buildTables(loadSeries(root, 'GA'))).toEqual(tables);
  });

  it('stops for a state the series cannot draw whole', () => {
    expect(() => loadSeries(root, 'AK')).toThrow(/does not support AK/);
    expect(() => loadSeries(root, 'CT')).toThrow(/does not support CT/);
  });
});
