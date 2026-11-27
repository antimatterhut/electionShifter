import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { RaceFile, ReferenceRow } from '../../pipeline/types.ts';
import { tier1, tier2 } from '../../pipeline/validate.ts';

// Phase 15: Alaska by House district. Everything here is recounted from the raw files without the pipeline adapter.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const csv = <T = Record<string, string>>(p: string, opts: Record<string, unknown> = {}) =>
  parse(read(p), { columns: true, skip_empty_lines: true, ...opts }) as T[];
const json = <T>(p: string) => JSON.parse(read(p)) as T;

const DOE: Record<number, string> = {
  2024: 'data/raw/ak-doe-2024/2026-11-27/ENRbyPrecinct.csv',
  2026: 'data/raw/ak-doe-2026/2026-11-27/GA_ENR_Precinct_State_of_Alaska.csv',
};
const raw = { 2024: csv(DOE[2024]!), 2026: csv(DOE[2026]!) } as Record<number, Record<string, string>[]>;
const feed = csv('data/raw/pushbuild-2026-ak/2026-11-27/ak.csv');

const HD99 = 'HD99 Fed Overseas Absentee';
const UNASSIGNED = '02999';
const DISTRICTS = Array.from({ length: 40 }, (_, i) => `02H${String(i + 1).padStart(2, '0')}`);

/** District unit of a precinct label, written independently of the adapter. */
function unitOf(label: string): string {
  if (label === HD99) return UNASSIGNED;
  const n = label.startsWith('District ') ? Number(label.split(' ')[1]) : Number(label.slice(0, 2));
  return `02H${String(n).padStart(2, '0')}`;
}

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  office: string;
  status: string;
  as_of: string;
  file: string;
  unit_count: number;
  method_note: string;
  validation: { tier1: string; tier2: string; max_diff_pct: number };
}
const manifest = json<{ races: Meta[] }>('public/data/v1/manifest.json');
const ak = manifest.races.filter((r) => r.state_po === 'AK');
const meta = (id: string) => ak.find((r) => r.race_id === id)!;
const race = (id: string) => json<RaceFile>(`public/data/v1/${meta(id).file}`);
const sum = (col: (number | null)[]) => col.reduce<number>((s, v) => s + v!, 0);

const CONTESTS: [string, number, string][] = [
  ['2024-AK-president-gen', 2024, 'U.S. President / Vice President'],
  ['2026-AK-governor-gen', 2026, 'Governor / Lieutenant Governor'],
  ['2026-AK-us-senate-gen', 2026, 'U.S. Senator'],
];

const units = csv('data/crosswalk/units.csv').filter((u) => u.state_po === 'AK');

describe('Alaska House plan: 2024 and 2026 use the same districts', () => {
  const precincts = (y: number) => [...new Set(raw[y]!.map((r) => r.Precinct_name!))].sort();

  it('both official files list exactly the same precincts, so every precinct is in the same district', () => {
    expect(precincts(2026)).toEqual(precincts(2024));
    expect(precincts(2026)).toHaveLength(523);
  });

  it('in each year, every precinct votes only in the House contest its label names, and all 40 districts appear', () => {
    for (const y of [2024, 2026]) {
      const seen = new Set<string>();
      for (const r of raw[y]!) {
        const h = /^House District (\d+)$/.exec(r.Contest_title!);
        if (h === null) continue;
        expect(unitOf(r.Precinct_name!), `${y} ${r.Precinct_name}`).toBe(`02H${h[1]!.padStart(2, '0')}`);
        seen.add(h[1]!);
      }
      expect(seen.size, String(y)).toBe(40);
    }
  });
});

describe('Alaska units and geometry', () => {
  it('the registry has 40 districts 02H01-02H40, one unallocated unit, and no boroughs', () => {
    expect(units.filter((u) => u.kind === 'ak_house_district').map((u) => u.unit_id)).toEqual(DISTRICTS);
    expect(units.filter((u) => u.kind !== 'ak_house_district').map((u) => [u.unit_id, u.kind, u.geo_key])).toEqual([[UNASSIGNED, 'unallocated', '']]);
    expect(units).toHaveLength(41);
  });

  it('the TopoJSON has exactly those 40 districts, each with a shape, under 400 KB', () => {
    const text = read('public/data/v1/geo/states/AK.topo.json');
    const geoms = JSON.parse(text).objects.counties.geometries as { id: string; type: string | null }[];
    expect(geoms.map((g) => g.id).sort()).toEqual(DISTRICTS);
    for (const g of geoms) expect(['Polygon', 'MultiPolygon'], g.id).toContain(g.type);
    expect(Buffer.byteLength(text)).toBeLessThan(400 * 1024);
  });
});

describe('Alaska races', () => {
  it('has 2024 President and 2026 Governor and U.S. Senate with the expected status and validation', () => {
    expect(ak.map((r) => r.race_id).sort()).toEqual(CONTESTS.map((c) => c[0]));
    expect(meta('2024-AK-president-gen')).toMatchObject({ status: 'certified', as_of: '2024-11-30', validation: { tier2: 'pass', max_diff_pct: 0 } });
    for (const id of ['2026-AK-governor-gen', '2026-AK-us-senate-gen']) {
      expect(meta(id), id).toMatchObject({ status: 'unofficial', as_of: '2026-11-23', validation: { tier1: 'pass', tier2: 'pending', max_diff_pct: 0 } });
    }
  });

  it('every race says it shows first-round votes', () => {
    for (const r of ak) expect(r.method_note, r.race_id).toContain('first-round (first-choice) votes');
  });

  it('covers the 40 districts; the unallocated unit is present only where HD99 voted', () => {
    expect(race('2026-AK-governor-gen').units).toEqual(DISTRICTS);
    expect(raw[2026]!.some((r) => r.Precinct_name === HD99 && r.Contest_title === 'Governor / Lieutenant Governor')).toBe(false);
    for (const id of ['2024-AK-president-gen', '2026-AK-us-senate-gen']) {
      expect(race(id).units, id).toEqual([UNASSIGNED, ...DISTRICTS]);
      expect(meta(id).unit_count, id).toBe(41);
    }
  });

  it.each(CONTESTS)('%s: every candidate x unit equals an independent recount of the raw rows', (id, year, contest) => {
    const rows = raw[year]!.filter((r) => r.Contest_title === contest);
    const want = new Map<string, number>();
    for (const r of rows) {
      const k = `${r.candidate_name}|${unitOf(r.Precinct_name!)}`;
      want.set(k, (want.get(k) ?? 0) + Number(r.total_votes));
    }
    const f = race(id);
    expect(f.candidates.map((c) => c.name).sort()).toEqual([...new Set(rows.map((r) => r.candidate_name!))].sort());
    f.candidates.forEach((c, i) => {
      f.units.forEach((u, j) => expect(f.votes[i]![j], `${c.name} ${u}`).toBe(want.get(`${c.name}|${u}`)));
    });
    // Write-ins: ballots - undervotes - overvotes - named votes, which is what total_votes must equal per unit.
    const perPrecinct = new Map(rows.map((r) => [r.Precinct_name!, r]));
    const total = new Map<string, number>();
    for (const [label, r] of perPrecinct) {
      const u = unitOf(label);
      total.set(u, (total.get(u) ?? 0) + Number(r.total_ballots) - Number(r.total_under_votes) - Number(r.total_over_votes));
    }
    f.units.forEach((u, j) => expect(f.total_votes[j], u).toBe(total.get(u)));
  });

  it('statewide sums equal the Division summary report, to the vote', () => {
    const totals = csv('data/reference/ak_summary_totals.csv');
    for (const id of ['2026-AK-governor-gen', '2026-AK-us-senate-gen']) {
      const f = race(id);
      const mine = totals.filter((t) => t.race_id === id);
      f.candidates.forEach((c, i) => expect(sum(f.votes[i]!), `${id} ${c.name}`).toBe(Number(mine.find((t) => t.candidate === c.name)!.votes)));
      expect(sum(f.other_votes), id).toBe(Number(mine.find((t) => t.party === 'W')!.votes));
      expect(mine).toHaveLength(f.candidates.length + 1);
    }
  });

  it('2024 President passes Tier 2 against the MEDSL state file (a different publisher) with no difference', () => {
    const refs = csv<ReferenceRow>('data/reference/statewide_totals.csv');
    expect(tier2(race('2024-AK-president-gen'), refs)).toBe(0);
  });

  it('2024 President per district equals the MEDSL county file, which also reports Alaska by district', () => {
    const medsl = csv('data/raw/medsl-countypres/2026-11-27/countypres_2000-2024.tab', { delimiter: '\t', relax_quotes: true }).filter(
      (r) => r.year === '2024' && r.state_po === 'AK' && (r.party === 'DEMOCRAT' || r.party === 'REPUBLICAN'),
    );
    const f = race('2024-AK-president-gen');
    const districts = new Set<string>();
    let differ = 0;
    for (const r of medsl) {
      const u = `02H${r.county_name!.replace(/^DISTRICT /, '').padStart(2, '0')}`;
      if (!DISTRICTS.includes(u)) continue;
      districts.add(u);
      const i = f.candidates.findIndex((c) => c.group === (r.party === 'DEMOCRAT' ? 'D' : 'R'));
      if (f.votes[i]![f.units.indexOf(u)] !== Number(r.candidatevotes)) differ++;
    }
    expect(districts.size).toBe(40);
    expect(differ).toBe(0);
  });

  it('adds multiple Republicans together and counts DEM/NON as Democratic', () => {
    const gov = race('2026-AK-governor-gen');
    expect(gov.candidates.filter((c) => c.group === 'R')).toHaveLength(3);
    const d = gov.candidates.filter((c) => c.group === 'D');
    expect(d.map((c) => c.party)).toEqual(['DEM']);
    expect(raw[2026]!.some((r) => r.candidate_name === d[0]!.name && r.Party_Code === 'DEM/NON')).toBe(true);
    expect(race('2026-AK-us-senate-gen').candidates.filter((c) => c.group === 'R')).toHaveLength(2);
  });
});

describe('blank rows and HD99 are counted once', () => {
  const blank = feed.filter((r) => r.level === 'county' && r.county!.trim() === '');
  const sameLine = (a: Record<string, string>, b: Record<string, string>) => a.contest === b.contest && a.candidate === b.candidate && a.party === b.party;

  it('the feed has blank county rows, in federal contests only, and they are NOT copies of the statewide rows', () => {
    expect(blank.length).toBe(8);
    expect([...new Set(blank.map((r) => r.contest))].sort()).toEqual(['U.S. Representative', 'U.S. Senator']);
    for (const b of blank) {
      const state = feed.find((r) => r.level === 'state' && sameLine(r, b))!;
      expect(Number(b.votes), b.candidate).toBeLessThan(Number(state.votes));
    }
  });

  it('feed district rows plus the blank row equal the statewide row exactly: the blank rows are the HD99 votes', () => {
    for (const b of blank) {
      const state = feed.find((r) => r.level === 'state' && sameLine(r, b))!;
      const labelled = feed.filter((r) => r.level === 'county' && r.county!.trim() !== '' && sameLine(r, b)).reduce((s, r) => s + Number(r.votes), 0);
      expect(labelled + Number(b.votes), b.candidate).toBe(Number(state.votes));
    }
    // The contests with blank rows are the ones HD99 votes in, in the official file.
    const hd99 = new Set(raw[2026]!.filter((r) => r.Precinct_name === HD99).map((r) => r.Contest_title));
    expect([...hd99].sort()).toEqual(['U.S. Representative', 'U.S. Senator']);
  });

  it('the emitted Senate race holds HD99 in 02999 only: districts plus 02999 equal the statewide total', () => {
    const f = race('2026-AK-us-senate-gen');
    f.candidates.forEach((c, i) => {
      const rows = raw[2026]!.filter((r) => r.Contest_title === 'U.S. Senator' && r.candidate_name === c.name);
      const hd = Number(rows.find((r) => r.Precinct_name === HD99)!.total_votes);
      const all = rows.reduce((s, r) => s + Number(r.total_votes), 0);
      expect(f.votes[i]![0], c.name).toBe(hd);
      expect(sum(f.votes[i]!.slice(1)), c.name).toBe(all - hd);
      expect(sum(f.votes[i]!), c.name).toBe(all);
    });
  });

  it('counting HD99 twice would fail validation', () => {
    const f = race('2026-AK-us-senate-gen');
    const doubled = structuredClone(f);
    const n = f.units.length;
    // The statewide row built from the emitted race itself, against a copy with the 02999 column added a second time.
    const state: RaceFile = { ...f, units: ['STATE'], votes: f.votes.map((c) => [sum(c)]), other_votes: [sum(f.other_votes)], total_votes: [sum(f.total_votes)] };
    doubled.units.push('extra');
    doubled.votes.forEach((c) => c.push(c[0]!));
    doubled.other_votes.push(f.other_votes[0]!);
    doubled.total_votes.push(f.total_votes[0]!);
    expect(doubled.units).toHaveLength(n + 1);
    expect(() => tier1(doubled, state, { minVotes: 0, pct: 0 })).toThrow(/FAILED/);
  });
});
