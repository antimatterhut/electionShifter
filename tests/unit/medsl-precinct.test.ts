import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Crosswalk } from '../../pipeline/crosswalk.ts';
import type { Unit } from '../../pipeline/geo.ts';
import { readZip } from '../../pipeline/lib/zip.ts';
import { buildRace } from '../../pipeline/normalize.ts';
import {
  classifyOffice,
  deriveZeros,
  extractStatewideRows,
  isNonCandidateLine,
  medslPrecinctAdapter,
  precinctValue,
  precinctVotes,
} from '../../pipeline/sources/medsl-precinct.ts';
import type { RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete } from '../../pipeline/validate.ts';

const COLS = ['precinct', 'office', 'party_detailed', 'party_simplified', 'mode', 'votes', 'county_name', 'county_fips', 'jurisdiction_name', 'jurisdiction_fips', 'candidate', 'district', 'dataverse', 'year', 'stage', 'state', 'special', 'writein', 'state_po'];
interface R {
  precinct: string;
  county: string;
  fips: string;
  candidate: string;
  party?: string;
  mode?: string;
  votes: string;
  office?: string;
  district?: string;
  dataverse?: string;
  special?: string;
  writein?: string;
  stage?: string;
}
const csv = (rows: R[], state_po = 'ZZ'): string =>
  [
    COLS.join(','),
    ...rows.map((r) => {
      const party = r.party ?? '';
      const v: Record<string, string> = {
        precinct: r.precinct,
        office: r.office ?? 'GOVERNOR',
        party_detailed: party,
        party_simplified: party,
        mode: r.mode ?? 'TOTAL',
        votes: r.votes,
        county_name: r.county,
        county_fips: r.fips,
        jurisdiction_name: r.county,
        jurisdiction_fips: r.fips,
        candidate: r.candidate,
        district: r.district ?? 'STATEWIDE',
        dataverse: r.dataverse ?? 'STATE',
        year: '2024',
        stage: r.stage ?? 'GEN',
        state: 'ZED',
        special: r.special ?? 'FALSE',
        writein: r.writein ?? 'FALSE',
        state_po,
      };
      return COLS.map((c) => (/[",\n]/.test(v[c]!) ? `"${v[c]!.replace(/"/g, '""')}"` : v[c])).join(',');
    }),
  ].join('\n');

const unit = (unit_id: string, name: string): Unit => ({ unit_id, state_po: 'ZZ', name, kind: 'county', geo_key: unit_id, valid_from: '2025c', valid_to: '' });
const units = ['99001', '99003', '99005'];
const xw = new Crosswalk([unit('99001', 'Aa'), unit('99003', 'Bb'), unit('99005', 'Cc')], []);
const map: RaceMapRow = {
  source_id: 'medsl-2024-precinct',
  source_file: 'zz.csv.gz',
  source_contest: 'GOVERNOR',
  race_id: '2024-ZZ-governor-gen',
  year: '2024',
  election_date: '2024-11-05',
  state_po: 'ZZ',
  office: 'governor',
  office_label: 'Governor',
  seat: '',
  stage: 'gen',
  status: 'unofficial',
  as_of: '',
  source_label: '',
  method_note: '',
};
const rowsFor = (r: R[]) => medslPrecinctAdapter(csv(r), map, xw);
const cand = (county: string, fips: string, precinct: string, a: string, b: string, extra: Partial<R> = {}): R[] => [
  { precinct, county, fips, candidate: 'ALPHA', party: 'DEMOCRAT', votes: a, ...extra },
  { precinct, county, fips, candidate: 'BETA', party: 'REPUBLICAN', votes: b, ...extra },
];

describe('precinct rollup to counties', () => {
  it('sums precincts per county and candidate', () => {
    const res = rowsFor([...cand('Aa', '99001', 'p1', '10', '20'), ...cand('Aa', '99001', 'p2', '5', '1'), ...cand('Bb', '99003', 'p1', '7', '8'), ...cand('Cc', '99005', 'p1', '0', '3')]);
    const race = buildRace(map.race_id, units, res.rows);
    const a = race.candidates.findIndex((c) => c.name === 'ALPHA');
    const b = race.candidates.findIndex((c) => c.name === 'BETA');
    expect(race.votes[a]).toEqual([15, 7, 0]);
    expect(race.votes[b]).toEqual([21, 8, 3]);
    expect(race.total_votes).toEqual([36, 15, 3]);
    assertComplete(race);
    expect(res.suppressed).toEqual([]);
  });

  it('applies the mode rule inside each precinct: TOTAL if the precinct has it, else every mode', () => {
    // p1 has TOTAL (plus sub-modes that must not be added); p2 has no TOTAL, so its modes are summed.
    const rows: R[] = [
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'ALPHA', party: 'DEMOCRAT', mode: 'TOTAL', votes: '100' },
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'ALPHA', party: 'DEMOCRAT', mode: 'EARLY', votes: '60' },
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'ALPHA', party: 'DEMOCRAT', mode: 'ELECTION DAY', votes: '40' },
      { precinct: 'p2', county: 'Aa', fips: '99001', candidate: 'ALPHA', party: 'DEMOCRAT', mode: 'EARLY', votes: '30' },
      { precinct: 'p2', county: 'Aa', fips: '99001', candidate: 'ALPHA', party: 'DEMOCRAT', mode: 'ELECTION DAY', votes: '12' },
    ];
    const res = medslPrecinctAdapter(csv(rows), map, xw);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]!.votes).toBe(142); // not 100 (TOTAL-only filter would drop p2) and not 242 (double counting p1)
  });

  it('keeps a suppressed (*) precinct as null for that county, never 0 and never a partial sum', () => {
    const res = rowsFor([
      ...cand('Aa', '99001', 'p1', '10', '20'),
      ...cand('Aa', '99001', 'p2', '*', '4'),
      ...cand('Bb', '99003', 'p1', '7', '8'),
      ...cand('Cc', '99005', 'p1', '1', '1'),
    ]);
    const alphaAa = res.rows.find((r) => r.unit_id === '99001' && r.candidate === 'ALPHA')!;
    const betaAa = res.rows.find((r) => r.unit_id === '99001' && r.candidate === 'BETA')!;
    expect(alphaAa.votes).toBeNull();
    expect(betaAa.votes).toBe(24); // the other candidate in the same county is unaffected
    expect(res.suppressed).toEqual(['99001|ALPHA']);
    const race = buildRace(map.race_id, units, res.rows);
    const a = race.candidates.findIndex((c) => c.name === 'ALPHA');
    expect(race.votes[a]![0]).toBeNull();
    expect(race.total_votes[0]).toBeNull();
    expect(race.votes[a]![1]).toBe(7);
    expect(() => assertComplete(race)).toThrow(/bad vote value null at unit 99001/);
  });

  it('a * in a sub-mode with no TOTAL row also makes the precinct null', () => {
    expect(precinctValue([{ mode: 'EARLY', votes: 5 }, { mode: 'ELECTION DAY', votes: null }])).toBeNull();
    expect(precinctValue([{ mode: 'TOTAL', votes: 9 }, { mode: 'EARLY', votes: null }])).toBe(9);
    expect(precinctValue([{ mode: 'TOTAL', votes: null }, { mode: 'EARLY', votes: 4 }])).toBeNull();
  });

  it('parses * and blank as null, numbers as integers, and rejects junk', () => {
    expect(precinctVotes('*', 'x')).toBeNull();
    expect(precinctVotes('', 'x')).toBeNull();
    expect(precinctVotes('0', 'x')).toBe(0);
    expect(precinctVotes('1234', 'x')).toBe(1234);
    expect(precinctVotes('3.0', 'x')).toBe(3);
    expect(() => precinctVotes('12.5', 'x')).toThrow();
    expect(() => precinctVotes('-4', 'x')).toThrow();
  });

  it('a county with no rows at all stays null (not reported)', () => {
    const res = rowsFor([...cand('Aa', '99001', 'p1', '1', '2'), ...cand('Bb', '99003', 'p1', '3', '4')]);
    const race = buildRace(map.race_id, units, res.rows);
    expect(race.total_votes).toEqual([3, 7, null]);
  });

  it('puts write-ins in other votes and drops undervotes and overvotes', () => {
    const res = rowsFor([
      ...cand('Aa', '99001', 'p1', '10', '20'),
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'WRITE-IN', votes: '3', writein: 'TRUE' },
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'UNDERVOTES', votes: '50' },
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'OVERVOTES', votes: '2' },
    ]);
    const race = buildRace(map.race_id, ['99001'], res.rows);
    expect(race.other_votes).toEqual([3]);
    expect(race.total_votes).toEqual([33]);
    expect(race.candidates.map((c) => c.name).sort()).toEqual(['ALPHA', 'BETA']);
  });

  it('ignores other offices, numbered districts, other stages and special elections', () => {
    const res = rowsFor([
      ...cand('Aa', '99001', 'p1', '10', '20'),
      ...cand('Aa', '99001', 'p1', '900', '900', { office: 'ATTORNEY GENERAL' }),
      ...cand('Aa', '99001', 'p1', '900', '900', { district: '004' }),
      ...cand('Aa', '99001', 'p1', '900', '900', { stage: 'PRI' }),
      ...cand('Aa', '99001', 'p1', '900', '900', { special: 'TRUE' }),
    ]);
    expect(res.rows.map((r) => r.votes)).toEqual([10, 20]);
  });

  it('fuses one candidate on two party lines', () => {
    const res = rowsFor([
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'ALPHA', party: 'DEMOCRAT', votes: '10' },
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'ALPHA', party: 'WORKING FAMILIES', votes: '4' },
      { precinct: 'p1', county: 'Aa', fips: '99001', candidate: 'BETA', party: 'REPUBLICAN', votes: '9' },
    ]);
    const race = buildRace(map.race_id, ['99001'], res.rows);
    const a = race.candidates.findIndex((c) => c.name === 'ALPHA');
    expect(race.votes[a]).toEqual([14]);
    expect(race.candidates).toHaveLength(2);
  });

  it('errors when the contest has no rows, and on an unmatched county label', () => {
    expect(() => medslPrecinctAdapter(csv(cand('Aa', '99001', 'p1', '1', '2'), 'ZZ'), { ...map, source_contest: 'TREASURER' }, xw)).toThrow(/no rows/);
    expect(() => rowsFor(cand('Nowhere', '', 'p1', '1', '2'))).toThrow();
  });
});

describe('derived zeros (owner decision)', () => {
  const row = (unit_id: string, candidate: string, party: string, votes = 5) => ({ race_id: 'r', unit_id, candidate, party, votes });
  const base = (u: string) => [row(u, 'A', 'DEMOCRAT'), row(u, 'B', 'REPUBLICAN'), row(u, 'M', 'LIBERTARIAN')];
  const ids = Array.from({ length: 10 }, (_, i) => `9900${i}`);
  it('fills a minor common candidate that has no rows in a county that has other rows', () => {
    const rows = ids.flatMap((u) => (u === '99003' ? [row(u, 'A', 'DEMOCRAT'), row(u, 'B', 'REPUBLICAN')] : base(u)));
    const z = deriveZeros('r', rows);
    expect(z.cells).toEqual(['99003|M']);
    expect(z.rows[0]!.votes).toBe(0);
  });
  it('never fills a Democratic or Republican nominee', () => {
    const rows = ids.flatMap((u) => (u === '99003' ? [row(u, 'B', 'REPUBLICAN'), row(u, 'M', 'LIBERTARIAN')] : base(u)));
    expect(deriveZeros('r', rows).cells).toEqual([]);
  });
  it('never fills a county that holds a variant spelling or a one-county name', () => {
    const rows = ids.flatMap((u) => (u === '99003' ? [row(u, 'A', 'DEMOCRAT'), row(u, 'B', 'REPUBLICAN'), row(u, 'B VARIANT', 'LIBERTARIAN')] : base(u)));
    expect(deriveZeros('r', rows).cells).toEqual([]);
  });
  it('does not fill a candidate that is listed in few counties', () => {
    const rows = ids.flatMap((u) => (u === '99001' ? base(u) : [row(u, 'A', 'DEMOCRAT'), row(u, 'B', 'REPUBLICAN')]));
    expect(deriveZeros('r', rows).cells).toEqual([]);
  });
});

describe('non-candidate lines', () => {
  it('recognizes ballot-count lines under the spellings the states use, and keeps real names', () => {
    for (const n of ['UNDERVOTES', 'UNDER VOTES', 'OVER VOTES', 'BLANKS', 'INVALID', 'INVALID VOTES', 'CAST VOTES', 'TOTAL VOTES CAST', '*NOT QUALIFIED 2*']) {
      expect(isNonCandidateLine(n), n).toBe(true);
    }
    for (const n of ['ALPHA', 'WRITE-IN', 'NOT A BLANK SLATE']) expect(isNonCandidateLine(n), n).toBe(false);
  });
});

describe('statewide office classification', () => {
  it('accepts statewide executive offices under their MEDSL titles', () => {
    expect(classifyOffice('GOVERNOR', 'STATEWIDE', 'FALSE', 'STATE')?.office).toBe('governor');
    expect(classifyOffice('GOVERNOR AND LIEUTENANT GOVERNOR', '', 'FALSE', 'STATE')?.office).toBe('governor');
    expect(classifyOffice('STATE TREASURER', 'STATEWIDE', 'FALSE', 'STATE')?.office).toBe('treasurer');
    expect(classifyOffice('COMMISSIONER OF PUBLIC LANDS', 'STATEWIDE', 'FALSE', 'STATE')?.office).toBe('land-commissioner');
  });
  it('rejects county offices with the same title, numbered districts, specials, judges and measures', () => {
    expect(classifyOffice('AUDITOR', '', 'FALSE', 'LOCAL')).toBeNull();
    expect(classifyOffice('TREASURER', '', 'FALSE', 'LOCAL')).toBeNull();
    expect(classifyOffice('CORPORATION COMMISSIONER', '001', 'FALSE', 'STATE')).toBeNull();
    expect(classifyOffice('GOVERNOR', 'STATEWIDE', 'TRUE', 'STATE')).toBeNull();
    expect(classifyOffice('SUPREME COURT JUSTICE', 'STATEWIDE', 'FALSE', 'STATE')).toBeNull();
    expect(classifyOffice('PROPOSITION 4', 'STATEWIDE', 'FALSE', 'STATE')).toBeNull();
    expect(classifyOffice('STATE HOUSE', '004', 'FALSE', 'STATE')).toBeNull();
  });
  it("accepts a STATEWIDE district even when MEDSL tags the row LOCAL (Oklahoma's Corporation Commissioner)", () => {
    expect(classifyOffice('CORPORATION COMMISSIONER', 'STATEWIDE', 'FALSE', 'LOCAL')?.office).toBe('corporation-commissioner');
  });
});

describe('statewide row extraction', () => {
  const two = (office: string, extra: Partial<R> = {}): R[] => [
    ...cand('Aa', '99001', 'p1', '1', '2', { office, ...extra }),
    ...cand('Bb', '99003', 'p1', '3', '4', { office, ...extra }),
  ];
  it('keeps statewide rows with all original columns and drops local, primary and legislative rows', () => {
    const text = csv([
      ...two('GOVERNOR'),
      ...two('STATE HOUSE', { district: '004' }),
      ...two('AUDITOR', { district: '', dataverse: 'LOCAL' }),
      ...two('GOVERNOR', { stage: 'PRI' }),
    ]);
    const ex = extractStatewideRows(text);
    expect(ex.rows).toBe(4);
    expect(ex.offices).toEqual(['GOVERNOR']);
    expect(ex.csv.split('\n')[0]).toBe(COLS.join(','));
    expect(ex.csv.trimEnd().split('\n')).toHaveLength(5);
  });
  it('drops an office found in only one county (a city office mislabeled STATEWIDE)', () => {
    const text = csv([...two('GOVERNOR'), ...cand('Aa', '99001', 'p1', '5', '6', { office: 'COMPTROLLER' })]);
    expect(extractStatewideRows(text).offices).toEqual(['GOVERNOR']);
  });
  it("drops New Hampshire's county treasurers even though MEDSL labels them STATEWIDE", () => {
    const text = csv([...two('GOVERNOR'), ...two('TREASURER')], 'NH');
    expect(extractStatewideRows(text).offices).toEqual(['GOVERNOR']);
  });
  it('quotes cells that contain commas or quotes so the subset parses back to the same rows', () => {
    const text = csv([...two('GOVERNOR', { candidate: 'A "B" C, JR' })]);
    const ex = extractStatewideRows(text);
    expect(ex.rows).toBe(4);
    const back = medslPrecinctAdapter(ex.csv, map, xw);
    expect(back.rows.map((r) => r.candidate)).toContain('A "B" C, JR');
  });
});

describe('zip reader', () => {
  /** Smallest valid zip with one deflated and one stored entry. */
  function makeZip(files: { name: string; data: Buffer; stored?: boolean }[]): Buffer {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const f of files) {
      const body = f.stored ? f.data : deflateRawSync(f.data);
      const name = Buffer.from(f.name);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(f.stored ? 0 : 8, 8);
      lh.writeUInt32LE(body.length, 18);
      lh.writeUInt32LE(f.data.length, 22);
      lh.writeUInt16LE(name.length, 26);
      locals.push(lh, name, body);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0);
      ch.writeUInt16LE(f.stored ? 0 : 8, 10);
      ch.writeUInt32LE(body.length, 20);
      ch.writeUInt32LE(f.data.length, 24);
      ch.writeUInt16LE(name.length, 28);
      ch.writeUInt32LE(offset, 42);
      centrals.push(ch, name);
      offset += lh.length + name.length + body.length;
    }
    const cd = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, end]);
  }
  it('reads deflated and stored entries and skips directories', () => {
    const z = makeZip([
      { name: 'a.csv', data: Buffer.from('x,y\n1,2\n'.repeat(50)) },
      { name: 'dir/', data: Buffer.alloc(0), stored: true },
      { name: 'b.txt', data: Buffer.from('hello'), stored: true },
    ]);
    const entries = readZip(z);
    expect(entries.map((e) => e.name)).toEqual(['a.csv', 'b.txt']);
    expect(entries[0]!.data.toString()).toBe('x,y\n1,2\n'.repeat(50));
    expect(entries[1]!.data.toString()).toBe('hello');
  });
  it('rejects a buffer that is not a zip', () => {
    expect(() => readZip(Buffer.from('not a zip file at all, just text'))).toThrow(/Not a zip/);
  });
});
