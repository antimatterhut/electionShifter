import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { latestSnapshot } from '../../pipeline/lib/snapshot.ts';
import { normLabel } from '../../pipeline/crosswalk.ts';
import type { RaceFile } from '../../pipeline/types.ts';
import { assertComplete } from '../../pipeline/validate.ts';

// Phase 14: Connecticut (169 towns -> 9 planning regions) and Rhode Island (39 towns -> 5 counties + 44999).
// Everything below recounts from the raw files and the committed crosswalk; it does not call the pipeline adapters.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const csv = <T>(text: string) => parse(text, { columns: true, skip_empty_lines: true, relax_quotes: true }) as T[];
const rawDir = (id: string) => latestSnapshot(join(root, 'data/raw'), id);

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  status: string;
  file: string;
  unit_count: number;
  validation: { tier1: string; tier2: string };
}
const manifest = JSON.parse(read('public/data/v1/manifest.json')) as { races: Meta[]; coverage: { year: number; state_po: string; office: string; state: string }[] };
const meta = (id: string) => {
  const m = manifest.races.find((r) => r.race_id === id);
  if (m === undefined) throw new Error(`${id} not in the manifest`);
  return m;
};
const race = (id: string) => JSON.parse(read(`public/data/v1/${meta(id).file}`)) as RaceFile;
const units = csv<{ unit_id: string; state_po: string; name: string; kind: string; geo_key: string }>(read('data/crosswalk/units.csv'));
const towns = csv<{ town: string; unit_id: string; town_geoid: string }>(read('data/crosswalk/ct_town_to_region.csv'));
const aliases = csv<{ source_id: string; state_po: string; source_label: string; unit_id: string }>(read('data/crosswalk/aliases.csv'));

type FeedRow = { state: string; level: string; county: string; contest: string; candidate: string; party: string; votes: string; contestTotalVotes: string };
const feed = (st: string) => csv<FeedRow>(readFileSync(join(rawDir('pushbuild-2026'), `${st}.csv`), 'utf8'));
type TownRow = Record<string, string>;
const townRows = (st: string) => csv<TownRow>(gunzipSync(readFileSync(join(rawDir('medsl-2024-town'), `${st}.csv.gz`))).toString('utf8'));
const total = (xs: (number | null)[]) => xs.reduce<number>((s, v) => s + (v ?? 0), 0);

describe('Connecticut crosswalk', () => {
  const regions = units.filter((u) => u.state_po === 'CT');

  it('maps 169 towns to exactly one of the 9 planning regions each', () => {
    expect(towns).toHaveLength(169);
    expect(new Set(towns.map((t) => normLabel(t.town))).size).toBe(169);
    expect(regions).toHaveLength(9);
    expect(regions.every((u) => u.kind === 'planning_region')).toBe(true);
    const ids = new Set(regions.map((u) => u.unit_id));
    for (const t of towns) expect(ids.has(t.unit_id), t.town).toBe(true);
    expect(new Set(towns.map((t) => t.unit_id))).toEqual(ids); // every region has at least one town
  });

  it('has the region sizes of the Census file', () => {
    const size = (id: string) => towns.filter((t) => t.unit_id === id).length;
    expect(regions.map((u) => size(u.unit_id))).toEqual([38, 6, 17, 19, 16, 21, 15, 19, 18]);
    expect(towns.find((t) => t.town === 'Hartford')?.unit_id).toBe('09110');
    expect(towns.find((t) => t.town === 'Fairfield')?.unit_id).toBe('09120'); // a town that shares its name with an old county
    expect(towns.find((t) => t.town === 'Stamford')?.unit_id).toBe('09190');
  });

  it('every town label in the 2026 feed and in MEDSL 2024 is a town of the table, and both have all 169', () => {
    const known = new Set(towns.map((t) => normLabel(t.town)));
    const feedTowns = new Set(feed('ct').filter((r) => r.level === 'county' && r.county.trim() !== '').map((r) => r.county));
    expect(feedTowns.size).toBe(169);
    for (const t of feedTowns) expect(known.has(normLabel(t)), `feed: ${t}`).toBe(true);
    const medslTowns = new Set(townRows('ct').map((r) => r.jurisdiction_name!));
    expect(medslTowns.size).toBe(169);
    for (const t of medslTowns) expect(known.has(normLabel(t)), `MEDSL: ${t}`).toBe(true);
  });

  it('town labels are not generic aliases (the old county name Fairfield must not resolve to a region by itself)', () => {
    expect(aliases.some((a) => a.state_po === 'CT')).toBe(false);
  });
});

describe('Connecticut 2026 (feed, by town)', () => {
  const GOV = '2026-CT-governor-gen';

  it('combines the party lines of one candidate into a single candidate', () => {
    const r = race(GOV);
    expect(r.candidates).toHaveLength(2);
    const rows = feed('ct').filter((x) => x.level === 'state' && x.contest === 'Governor and Lieutenant Governor');
    const lines = (name: string) => rows.filter((x) => x.candidate === name && x.party !== 'WI');
    const d = r.candidates.find((c) => c.group === 'D')!;
    expect(lines(d.name).map((x) => x.party).sort()).toEqual(['D', 'WF']);
    const want = lines(d.name).reduce((s, x) => s + Number(x.votes), 0);
    expect(total(r.votes[r.candidates.indexOf(d)]!)).toBe(want);
    expect(want).toBeGreaterThan(Number(lines(d.name).find((x) => x.party === 'D')!.votes)); // more than the D line alone
    const rep = r.candidates.find((c) => c.group === 'R')!;
    expect(lines(rep.name).map((x) => x.party).sort()).toEqual(['IND', 'R']);
  });

  it('every region equals the sum of its towns, recounted from the raw feed', () => {
    const r = race(GOV);
    const region = new Map(towns.map((t) => [normLabel(t.town), t.unit_id]));
    const sum = new Map<string, number>();
    for (const x of feed('ct').filter((y) => y.level === 'county' && y.contest === 'Governor and Lieutenant Governor' && y.county.trim() !== '')) {
      if (x.party === 'WI') continue;
      const k = `${region.get(normLabel(x.county))}|${x.candidate}`;
      sum.set(k, (sum.get(k) ?? 0) + Number(x.votes));
    }
    expect(r.units).toEqual(['09110', '09120', '09130', '09140', '09150', '09160', '09170', '09180', '09190']);
    r.candidates.forEach((c, i) => r.units.forEach((u, j) => expect(r.votes[i]![j], `${c.name} ${u}`).toBe(sum.get(`${u}|${c.name}`))));
  });

  it('is complete, passes Tier 1, and its total equals the feed total', () => {
    const r = race(GOV);
    assertComplete(r);
    const m = meta(GOV);
    expect(m.validation.tier1).toBe('pass');
    expect(m.status).toBe('unofficial');
    const feedTotal = Number(feed('ct').find((x) => x.level === 'state' && x.contest === 'Governor and Lieutenant Governor')!.contestTotalVotes);
    expect(total(r.total_votes)).toBe(feedTotal);
  });

  it('emits the five statewide offices, each passing Tier 1', () => {
    const ids = manifest.races.filter((r) => r.state_po === 'CT' && r.year === 2026).map((r) => r.race_id).sort();
    expect(ids).toEqual(['2026-CT-attorney-general-gen', '2026-CT-comptroller-gen', '2026-CT-governor-gen', '2026-CT-secretary-of-state-gen', '2026-CT-treasurer-gen']);
    for (const id of ids) expect(meta(id).validation.tier1, id).toBe('pass');
  });
});

describe('Connecticut 2024 (MEDSL town rows)', () => {
  it('President and Senate: 9 regions, certified, Tier 2 pass', () => {
    for (const id of ['2024-CT-president-gen', '2024-CT-us-senate-gen']) {
      const m = meta(id);
      expect(m.status, id).toBe('certified');
      expect(m.validation, id).toMatchObject({ tier1: 'na', tier2: 'pass' });
      expect(race(id).units).toHaveLength(9);
      assertComplete(race(id));
    }
  });

  it('region sums equal an independent recount of the raw town rows (TOTAL where a precinct has it, else the modes)', () => {
    const region = new Map(towns.map((t) => [normLabel(t.town), t.unit_id]));
    const rows = townRows('ct').filter((r) => r.office === 'US PRESIDENT' && r.writein === 'FALSE');
    const per = new Map<string, { total: number | null; modes: number; town: string }>();
    for (const r of rows) {
      const k = `${r.jurisdiction_fips}|${r.precinct}|${r.candidate}`;
      const e = per.get(k) ?? { total: null, modes: 0, town: r.jurisdiction_name! };
      if (r.mode === 'TOTAL') e.total = (e.total ?? 0) + Number(r.votes);
      else e.modes += Number(r.votes);
      per.set(k, e);
    }
    const sum = new Map<string, number>();
    for (const [k, e] of per) {
      const cand = k.split('|')[2]!;
      const key = `${region.get(normLabel(e.town))}|${cand}`;
      sum.set(key, (sum.get(key) ?? 0) + (e.total ?? e.modes));
    }
    const r = race('2024-CT-president-gen');
    expect(r.candidates.length).toBeGreaterThanOrEqual(5);
    r.candidates.forEach((c, i) => r.units.forEach((u, j) => expect(r.votes[i]![j], `${c.name} ${u}`).toBe(sum.get(`${u}|${c.name}`))));
  });

  it('Senate fuses the Democratic and Working Families lines of one candidate', () => {
    const r = race('2024-CT-us-senate-gen');
    expect(r.candidates.filter((c) => c.group === 'D')).toHaveLength(1);
    const lines = townRows('ct').filter((x) => x.office === 'US SENATE' && x.candidate.includes('MURPHY') && x.mode === 'TOTAL');
    expect(new Set(lines.map((x) => x.party_detailed))).toEqual(new Set(['DEMOCRAT', 'WORKING FAMILIES']));
    const d = r.candidates.findIndex((c) => c.group === 'D');
    expect(total(r.votes[d]!)).toBe(lines.reduce((s, x) => s + Number(x.votes), 0));
  });

  it('CT has no pending 2024 note any more, and the 8 old county FIPS are still not units', () => {
    expect(manifest.coverage.some((c) => c.state_po === 'CT' && c.year === 2024 && c.state === 'pending')).toBe(false);
    const ids = new Set(units.map((u) => u.unit_id));
    for (const old of ['09001', '09003', '09005', '09007', '09009', '09011', '09013', '09015']) expect(ids.has(old), old).toBe(false);
  });
});

describe('Connecticut Governor 2026 against President 2024', () => {
  it('both races cover the same 9 regions, so the pair is comparable on every unit', () => {
    expect(race('2026-CT-governor-gen').units).toEqual(race('2024-CT-president-gen').units);
  });
});

describe('Rhode Island (39 towns -> 5 counties, federal precinct -> 44999)', () => {
  const riAliases = aliases.filter((a) => a.state_po === 'RI');

  it('the unallocated unit exists with no geometry; the 5 counties have geometry', () => {
    const ri = units.filter((u) => u.state_po === 'RI');
    expect(ri.map((u) => u.unit_id)).toEqual(['44001', '44003', '44005', '44007', '44009', '44999']);
    expect(ri.find((u) => u.unit_id === '44999')).toMatchObject({ kind: 'unallocated', geo_key: '' });
    const topo = JSON.parse(read('public/data/v1/geo/states/RI.topo.json')) as { objects: { counties: { geometries: { id: string }[] } } };
    expect(topo.objects.counties.geometries.map((g) => g.id).sort()).toEqual(['44001', '44003', '44005', '44007', '44009']);
  });

  it('the 39 town aliases agree with MEDSL town and county columns', () => {
    const pairs = new Map<string, string>();
    for (const r of townRows('ri')) pairs.set(r.jurisdiction_name!, r.county_name!);
    const byCounty: Record<string, string> = { BRISTOL: '44001', KENT: '44003', NEWPORT: '44005', PROVIDENCE: '44007', WASHINGTON: '44009' };
    let realTowns = 0;
    for (const [town, county] of pairs) {
      const alias = riAliases.find((a) => normLabel(a.source_label) === normLabel(town));
      expect(alias, town).toBeDefined();
      if (town === 'FEDERAL') expect(alias!.unit_id).toBe('44999');
      else {
        expect(alias!.unit_id, town).toBe(byCounty[county]);
        if (town !== 'PROVIDENCE LIMITED') realTowns++;
      }
    }
    expect(realTowns).toBe(39);
    const feedLabels = new Set(feed('ri').filter((r) => r.level === 'county').map((r) => normLabel(r.county)));
    const medslLabels = new Set([...pairs.keys()].filter((t) => t !== 'PROVIDENCE LIMITED').map(normLabel));
    expect(feedLabels).toEqual(medslLabels);
  });

  it('2026 state offices have the 5 counties and no 44999, and pass Tier 1', () => {
    const ids = manifest.races.filter((r) => r.state_po === 'RI' && r.year === 2026).map((r) => r.race_id).sort();
    expect(ids).toEqual(['2026-RI-attorney-general-gen', '2026-RI-governor-gen', '2026-RI-lt-governor-gen', '2026-RI-secretary-of-state-gen', '2026-RI-treasurer-gen', '2026-RI-us-senate-gen']);
    for (const id of ids.filter((i) => !i.includes('senate'))) {
      expect(race(id).units, id).toHaveLength(5);
      expect(meta(id).validation.tier1, id).toBe('pass');
    }
  });

  it('2026 Senate keeps the federal-precinct ballots in 44999 and still equals the statewide row', () => {
    const r = race('2026-RI-us-senate-gen');
    expect(r.units).toEqual(['44001', '44003', '44005', '44007', '44009', '44999']);
    const fed = feed('ri').filter((x) => x.level === 'county' && x.county === 'Federal' && x.contest === 'Senator in Congress');
    expect(fed.length).toBeGreaterThan(0);
    const j = r.units.indexOf('44999');
    for (const x of fed.filter((y) => y.party !== '')) {
      const name = x.candidate.replace(/\s*\([^)]*\)$/, '');
      const i = r.candidates.findIndex((c) => c.name === name);
      expect(r.votes[i]![j], name).toBe(Number(x.votes));
    }
    const stateRow = feed('ri').find((x) => x.level === 'state' && x.contest === 'Senator in Congress' && x.party === 'DEM')!;
    const d = r.candidates.findIndex((c) => c.group === 'D');
    expect(total(r.votes[d]!)).toBe(Number(stateRow.votes));
    expect(meta('2026-RI-us-senate-gen').validation.tier1).toBe('pass');
  });

  it('candidate names carry no party tag', () => {
    for (const m of manifest.races.filter((x) => x.state_po === 'RI' && x.year === 2026)) {
      for (const c of race(m.race_id).candidates) expect(c.name, m.race_id).not.toMatch(/\([A-Za-z]+\)$/);
    }
  });

  it('2024 President and Senate: Tier 2 pass with the federal precinct in 44999 (they failed by 0.46% without it)', () => {
    for (const id of ['2024-RI-president-gen', '2024-RI-us-senate-gen']) {
      expect(meta(id).validation, id).toMatchObject({ tier2: 'pass' });
      const r = race(id);
      assertComplete(r);
      expect(r.units).toHaveLength(6);
      expect(r.total_votes[r.units.indexOf('44999')], id).toBeGreaterThan(0);
    }
  });
});

describe('New England states that stay as they were', () => {
  it('Maine is still not emitted for 2024 President or Senate (overseas ballots are in no town file)', () => {
    expect(manifest.races.filter((r) => r.state_po === 'ME' && r.year === 2024)).toEqual([]);
  });
});
