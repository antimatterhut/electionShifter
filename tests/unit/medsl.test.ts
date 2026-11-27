import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Crosswalk } from '../../pipeline/crosswalk.ts';
import type { Unit } from '../../pipeline/geo.ts';
import { buildRace } from '../../pipeline/normalize.ts';
import { applyModeRule, medslCountyAdapter } from '../../pipeline/sources/medsl-county.ts';
import { medslSenateAdapter } from '../../pipeline/sources/medsl-senate.ts';
import { fullName, medslReference, surnameOf } from '../../pipeline/sources/medsl.ts';
import type { RaceMapRow } from '../../pipeline/types.ts';
import { matchKey, tier2 } from '../../pipeline/validate.ts';

const fx = (n: string) => readFileSync(join(process.cwd(), 'tests/fixtures', n), 'utf8');
const unit = (unit_id: string, state_po: string, name: string): Unit => ({
  unit_id,
  state_po,
  name,
  kind: 'county',
  geo_key: unit_id,
  valid_from: '2025c',
  valid_to: '',
});
const txUnits = [unit('48001', 'TX', 'Alpha'), unit('48003', 'TX', 'Beta'), unit('48005', 'TX', 'Gamma'), unit('48007', 'TX', 'Delta')];
const xw = new Crosswalk([...txUnits, unit('31001', 'NE', 'Alpha')], []);
const mapRow = (over: Partial<RaceMapRow>): RaceMapRow => ({
  source_id: 'medsl-countypres',
  source_file: 'x',
  source_contest: '',
  race_id: '2024-TX-president-gen',
  year: '2024',
  election_date: '2024-11-05',
  state_po: 'TX',
  office: 'president',
  office_label: 'President',
  seat: '',
  stage: 'gen',
  status: 'certified',
  as_of: '',
  source_label: '',
  method_note: '',
  ...over,
});

describe('MEDSL mode rule', () => {
  it('uses TOTAL when present and does not add the other modes to it', () => {
    expect(applyModeRule([{ mode: 'TOTAL', votes: 60 }, { mode: 'EARLY VOTING', votes: 40 }, { mode: 'ELECTION DAY', votes: 20 }])).toBe(60);
  });
  it('sums every mode when there is no TOTAL (the county must not vanish)', () => {
    expect(applyModeRule([{ mode: '', votes: 10 }, { mode: '', votes: 20 }])).toBe(30);
    expect(applyModeRule([{ mode: 'VOTE CENTER', votes: 7 }])).toBe(7);
  });
  it('sums several TOTAL lines of one bucket', () => {
    expect(applyModeRule([{ mode: 'TOTAL', votes: 288 }, { mode: 'TOTAL', votes: 519 }])).toBe(807);
  });
  it('a blank is null, and a blank TOTAL is not replaced by a partial sum of the modes', () => {
    expect(applyModeRule([{ mode: 'TOTAL', votes: null }, { mode: 'EARLY', votes: 5 }])).toBeNull();
    expect(applyModeRule([{ mode: 'EARLY', votes: null }, { mode: 'ABSENTEE', votes: 5 }])).toBe(5);
    expect(applyModeRule([{ mode: 'EARLY', votes: null }])).toBeNull();
  });
});

describe('MEDSL county presidential adapter', () => {
  const res = medslCountyAdapter(fx('medsl-countypres-sample.tab'), mapRow({}), xw);
  const race = buildRace('2024-TX-president-gen', ['48001', '48003', '48005', '48007'], res.rows);
  const col = (name: string) => race.votes[race.candidates.findIndex((c) => c.name === name)]!;

  it('keeps every county: TOTAL county, no-TOTAL county and VOTE CENTER-only county', () => {
    expect(col('ALPHA D').slice(0, 3)).toEqual([60, 35, 7]);
    expect(col('ALPHA R').slice(0, 3)).toEqual([30, 80, 12]);
  });
  it('ignores other years and turnout/undervote rows, and puts the OTHER bucket in other_votes', () => {
    expect(race.candidates.map((c) => c.name)).toEqual(['ALPHA D', 'ALPHA R', 'ALPHA L']);
    expect(race.other_votes.slice(0, 3)).toEqual([5, 5, 1]);
    expect(race.total_votes.slice(0, 3)).toEqual([100, 124, 20]);
  });
  it('a candidate with no line in a county is 0 only when the others add up to the county total', () => {
    expect(col('ALPHA L')[2]).toBe(0);
    expect(res.derived_zero).toEqual(['48005|ALPHA L']);
  });
  it('a blank that does not reconcile stays null, never 0', () => {
    expect(col('ALPHA L')[3]).toBeNull();
  });
  it('an unmatched county label is an error', () => {
    const bad = fx('medsl-countypres-sample.tab').replace('48003\t', 'ZZZ\t').replace(/"BETA"/g, '"NOWHERE"');
    expect(() => medslCountyAdapter(bad, mapRow({}), xw)).toThrow(/Unmatched geography label/);
  });
  it('a documented exclusion is skipped instead of failing', () => {
    const text = fx('medsl-countypres-sample.tab').replace(/48007\t/g, 'NA\t').replace(/"DELTA"/g, '"KANSAS CITY"');
    const x2 = new Crosswalk(
      [...txUnits],
      [],
      [{ source_id: 'medsl-countypres', state_po: 'TX', source_label: 'KANSAS CITY', reason: 'test' }],
    );
    const out = medslCountyAdapter(text, mapRow({}), x2);
    expect(out.rows.some((r) => r.unit_id === '48007')).toBe(false);
  });
});

describe('MEDSL Senate adapter', () => {
  const m = (special: boolean) =>
    mapRow({
      source_id: 'medsl-2024',
      state_po: 'NE',
      office: 'us-senate',
      race_id: special ? '2024-NE-us-senate-special-gen' : '2024-NE-us-senate-gen',
      source_contest: special ? 'special' : 'regular',
    });
  const regular = () => buildRace('2024-NE-us-senate-gen', ['31001'], medslSenateAdapter(fx('medsl-senate-sample.csv'), m(false), xw).rows);
  const special = () =>
    buildRace('2024-NE-us-senate-special-gen', ['31001'], medslSenateAdapter(fx('medsl-senate-sample.csv'), m(true), xw).rows);

  it('splits the regular and special races of one state', () => {
    expect(regular().candidates.map((c) => c.name)).toEqual(['TWO DEM', 'ONE REP']);
    expect(special().candidates.map((c) => c.name)).toEqual(['FOUR DEM', 'THREE REP']);
  });
  it('write-ins, scatter and "none of these" are other votes; undervotes are dropped', () => {
    expect(regular().other_votes).toEqual([5]);
    expect(regular().total_votes).toEqual([100]);
  });
  it('maps "DEMOCRATIC" and the Democratic/Working Families line to the Democratic group', () => {
    expect(special().candidates.map((c) => c.group)).toEqual(['D', 'R']);
  });
  it('refuses a source_contest that is not regular or special', () => {
    expect(() => medslSenateAdapter(fx('medsl-senate-sample.csv'), { ...m(false), source_contest: '' }, xw)).toThrow(/regular/);
  });
});

describe('MEDSL reference rows', () => {
  const head =
    'year,state,state_po,state_fips,state_ic,office,candidate,party_detailed,party_simplified,writein,mode,votes,totalvotes,stage,special,unofficial,version';
  const line = (cand: string, wi: string, votes: number, o: { special?: string; unofficial?: string } = {}) =>
    `2024,X,ZZ,00,0,US SENATE,${cand},P,OTHER,${wi},TOTAL,${votes},1000,GEN,${o.special ?? 'FALSE'},${o.unofficial ?? 'FALSE'},2025-11-20`;
  const q = { race_id: 'r', state_po: 'ZZ', office: 'US SENATE', source_url: 'u', retrieved: 's', commit: 'c' };

  it('surnames: comma form, suffixes, middle initials', () => {
    expect(surnameOf('LAST, FIRST M.')).toBe('LAST');
    expect(surnameOf('FIRST LOVE JR.')).toBe('LOVE');
    expect(surnameOf('A B C KING III')).toBe('KING');
    expect(fullName('LAST, FIRST M.')).toBe('FIRST M LAST');
    expect(fullName('W. C. YOUNG')).toBe('W C YOUNG');
  });
  it('named write-ins count, generic write-in and scatter rows do not', () => {
    const csv = [
      head,
      line('ONE NAMED', 'FALSE', 10),
      line('TWO WRITEIN', 'TRUE', 5),
      line('WRITE-IN', 'TRUE', 7),
      line('SCATTERING', 'TRUE', 1),
      line('UNDERVOTES', 'FALSE', 3),
    ].join('\n');
    expect(medslReference(csv, q).map((r) => r.candidate_match)).toEqual(['NAMED', 'WRITEIN']);
  });
  it('two candidates with one surname each get their full name as the match', () => {
    const csv = [head, line('AAA YOUNG', 'FALSE', 10), line('W C YOUNG', 'FALSE', 5)].join('\n');
    expect(medslReference(csv, q).map((r) => r.candidate_match)).toEqual(['AAA YOUNG', 'W C YOUNG']);
  });
  it('picks the special race only when asked, and is certified only if nothing is flagged unofficial', () => {
    const csv = [head, line('REG ONE', 'FALSE', 10), line('SPE ONE', 'FALSE', 20, { special: 'TRUE', unofficial: 'TRUE' })].join('\n');
    const reg = medslReference(csv, q);
    const spe = medslReference(csv, { ...q, special: true });
    expect(reg.map((r) => r.candidate_match)).toEqual(['ONE']);
    expect(reg[0]!.status).toBe('certified');
    expect(spe[0]!.status).toBe('unofficial');
    expect(medslReference(csv, { ...q, state_po: 'YY' })).toEqual([]);
  });
});

describe('Tier 2 name matching', () => {
  it('ignores periods, commas and spacing', () => {
    expect(matchKey('First M. Last')).toBe(matchKey('FIRST M LAST'));
    expect(matchKey('LAST, FIRST')).toBe('LAST FIRST');
  });
  it('still fails when a county sum is off by more than max(50 votes, 0.05%)', () => {
    const race = buildRace('r', ['a'], [
      { race_id: 'r', unit_id: 'a', candidate: 'ONE DEM', party: 'DEMOCRAT', votes: 1_000_000 },
      { race_id: 'r', unit_id: 'a', candidate: 'TWO REP', party: 'REPUBLICAN', votes: 900_000 },
    ]);
    const ref = (d: number) => [
      { race_id: 'r', candidate_match: 'DEM', votes: String(d), total_votes: '0', status: 'certified', source_url: '', retrieved: '', note: '' },
      { race_id: 'r', candidate_match: 'REP', votes: '900000', total_votes: '0', status: 'certified', source_url: '', retrieved: '', note: '' },
    ];
    expect(() => tier2(race, ref(1_000_400))).not.toThrow();
    expect(() => tier2(race, ref(1_000_600))).toThrow(/Tier 2/);
  });
});
