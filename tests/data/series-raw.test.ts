import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import mapshaper from 'mapshaper';
import { describe, expect, it } from 'vitest';
import { GA_ELECTIONS, statewideFile } from '../../pipeline/fetch/ga-sos.ts';
import { FEC_FILES } from '../../pipeline/fetch/fec.ts';
import { parseUnitsCsv } from '../../pipeline/geo.ts';
import { parseAcs } from '../../pipeline/sources/acs.ts';
import { parseFecPresidential } from '../../pipeline/sources/fec.ts';
import { contestNamed, parseResultsPage, type ResultsPage } from '../../pipeline/sources/ga-sos.ts';
import { parseDelineation } from '../../pipeline/sources/omb.ts';

// The raw files of the swing-map series, as downloaded 2026-11-30 (UTC). Each must hold what the series needs.
const raw = (...p: string[]) => readFileSync(join(process.cwd(), 'data/raw', ...p));
const units = parseUnitsCsv(readFileSync(join(process.cwd(), 'data/crosswalk/units.csv'), 'utf8')).filter((u) => u.state_po === 'GA');
const fips = units.map((u) => u.unit_id).sort();

it('Georgia has 159 counties in the unit list', () => {
  expect(fips).toHaveLength(159);
});

describe('federal presidential totals', () => {
  // Read from the files by hand-checkable rows: [Democratic, Republican, all votes].
  const georgia: Record<string, [number, number, number]> = {
    2008: [1844123, 2048759, 3924486],
    2012: [1773827, 2078688, 3900050],
    2016: [1877963, 2089104, 4114732],
    2020: [2473633, 2461854, 4999960],
    2024: [2548017, 2663117, 5250905],
  };
  const national: Record<string, [number, number]> = {
    2008: [69498516, 59948323],
    2012: [65915795, 60933504],
    2016: [65853514, 62984828],
    2020: [81283501, 74223975],
    2024: [75017613, 77302580],
  };

  it.each(Object.entries(FEC_FILES))('%s: Georgia and national totals parse', (year, file) => {
    const r = parseFecPresidential(raw('fec-federal-elections', '2026-11-30', file));
    const ga = r.states.get('GA')!;
    expect([ga.dem, ga.rep, ga.total]).toEqual(georgia[year]);
    expect([r.national.dem, r.national.rep]).toEqual(national[year]);
  });
});

describe('Georgia Secretary of State pages', () => {
  const dir = join(process.cwd(), 'data/raw/ga-sos/2026-11-30');
  const files = readdirSync(dir).filter((f) => f !== 'SOURCE.json').sort();
  const pages = new Map<string, ResultsPage>(files.map((f) => [f, parseResultsPage(raw('ga-sos', '2026-11-30', f))]));
  const statewide = pages.get(statewideFile(2026))!;
  const counties = [...pages].filter(([f]) => f.startsWith('2026-') && f !== statewideFile(2026)).map(([, p]) => p);

  it('holds both statewide pages and all 159 county pages of 2026, every one official', () => {
    expect(files).toHaveLength(GA_ELECTIONS.length + 159);
    expect(counties).toHaveLength(159);
    expect([...pages.values()].filter((p) => !p.official)).toEqual([]);
    expect(statewide.as_of).toBe('2026-11-20');
    expect(new Set(counties.map((p) => p.election_date))).toEqual(new Set(['2026-11-03']));
    expect(pages.get(statewideFile(2024))!.election_date).toBe('2024-11-05');
  });

  it('names exactly the 159 counties of the unit list', () => {
    expect(counties.map((p) => p.locality).sort()).toEqual(units.map((u) => `${u.name} County`).sort());
  });

  it('county votes add to the statewide figure for every statewide candidate in every statewide contest', () => {
    // Every candidate office elected statewide; the two Public Service Commission seats are named by district.
    const offices = [
      'US Senate', 'Governor', 'Lieutenant Governor', 'Secretary of State', 'Attorney General', 'Commissioner of Agriculture',
      'Commissioner of Insurance', 'State School Superintendent', 'Commissioner of Labor', 'PSC - District 3', 'PSC - District 5',
    ];
    for (const contest of offices.map((n) => contestNamed(statewide, n))) {
      for (const option of contest.options) {
        const sum = counties.reduce((total, p) => {
          const hit = p.contests.find((c) => c.name === contest.name)?.options.filter((o) => o.name === option.name) ?? [];
          expect(hit, `${p.locality} ${contest.name}`).toHaveLength(1);
          return total + hit[0]!.votes;
        }, 0);
        expect(sum, `${contest.name} ${option.party}`).toBe(option.votes);
      }
    }
  });

  it('has the certified 2026 U.S. Senate totals the plan quotes', () => {
    const senate = statewide.contests.find((c) => c.name === 'US Senate')!;
    expect(Object.fromEntries(senate.options.map((o) => [o.party, o.votes]))).toEqual({ Dem: 2469059, Rep: 1713673 });
    expect(senate.total).toBe(4182732);
  });
});

describe('survey tables', () => {
  it.each([[2012, 'B01003'], [2024, 'B01003'], [2024, 'B15003']])('%s %s covers every county once', (year, table) => {
    const rows = parseAcs(raw('census-acs', '2026-11-30', `acs5-${year}-${table}-state13.json`), String(table));
    expect([...rows.keys()].sort()).toEqual(fips);
  });
});

describe('metro areas and boundaries', () => {
  it('lists 29 counties for the Atlanta metropolitan area, all in Georgia', () => {
    const rows = parseDelineation(raw('omb-delineation-2023', '2026-11-30', 'list1_2023.xlsx'));
    const atlanta = rows.filter((r) => r.title.startsWith('Atlanta-Sandy Springs-Roswell'));
    expect(new Set(atlanta.map((r) => r.cbsa)).size).toBe(1);
    expect(atlanta.every((r) => r.metropolitan && fips.includes(r.fips))).toBe(true);
    expect(new Set(atlanta.map((r) => r.fips)).size).toBe(29);
  });

  it('draws exactly the 159 counties of the unit list in the detailed county file', async () => {
    const out = await mapshaper.applyCommands(`-i in.zip -filter 'STATEFP=="13"' -filter-fields GEOID -o out.csv`, {
      'in.zip': raw('census-cb-500k', '2026-11-30', 'cb_2025_us_county_500k.zip'),
    });
    expect(String(out['out.csv']).trim().split(/\r?\n/).slice(1).sort()).toEqual(fips);
  });
});
