import { describe, expect, it } from 'vitest';
import { Crosswalk } from '../../pipeline/crosswalk.ts';
import type { Unit } from '../../pipeline/geo.ts';
import { readXls, type Sheet } from '../../pipeline/lib/xls.ts';
import { readXlsx } from '../../pipeline/lib/xlsx.ts';
import { buildRace } from '../../pipeline/normalize.ts';
import { alRows, type AlFiles } from '../../pipeline/sources/al-sos.ts';
import { caRows } from '../../pipeline/sources/ca-sos.ts';
import { deRows } from '../../pipeline/sources/de-doe.ts';
import { resultsExportRows, totalsFileFor } from '../../pipeline/sources/results-export.ts';
import { partyWords } from '../../pipeline/sources/state-common.ts';
import { vtRows } from '../../pipeline/sources/vt-sos.ts';
import { STATEWIDE_UNIT, type AdapterResult, type RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete, tier1 } from '../../pipeline/validate.ts';
import { xlsxFile, xlsFile } from './state-fixtures.ts';

const unit = (unit_id: string, state_po: string, name: string): Unit => ({
  unit_id,
  state_po,
  name,
  kind: 'county',
  geo_key: unit_id,
  valid_from: '2025c',
  valid_to: '',
});
const xw = new Crosswalk(
  [
    unit('01001', 'AL', 'Autauga'), unit('01115', 'AL', 'St. Clair'),
    unit('06001', 'CA', 'Alameda'), unit('06075', 'CA', 'San Francisco'),
    unit('10001', 'DE', 'Kent'), unit('10003', 'DE', 'New Castle'), unit('10005', 'DE', 'Sussex'),
    unit('46011', 'SD', 'Brookings'), unit('46013', 'SD', 'Brown'),
    unit('50001', 'VT', 'Addison'), unit('50007', 'VT', 'Chittenden'),
  ],
  [{ source_id: 'sd-sos-2026', state_po: 'SD', source_label: 'Brown (Vote Center)', unit_id: '46013' }],
);

const map = (source_id: string, state_po: string, source_contest: string): RaceMapRow =>
  ({ source_id, state_po, source_contest, race_id: `2026-${state_po}-governor-gen`, source_file: 'f' }) as RaceMapRow;

/** Build the race and its statewide rows, check completeness and Tier 1, and return votes by candidate name. */
function check(res: AdapterResult, m: RaceMapRow, units: string[]) {
  const race = buildRace(m.race_id, units, res.rows);
  assertComplete(race);
  tier1(race, buildRace(m.race_id, [STATEWIDE_UNIT], res.statewide));
  const votes = Object.fromEntries(race.candidates.map((c, i) => [c.name, race.votes[i]]));
  return { race, votes };
}

describe('xls reader (BIFF8)', () => {
  const cells = {
    rows: [
      ['Contest Title', 'Party', 'Candidate', 'Precinct one', 'Precinct two'],
      ['GOVERNOR', 'DEM', 'Cand Á', 7, 123456],
      ['GOVERNOR', 'REP', 'Cand B', 0.5, -3],
    ],
  };

  for (const small of [false, true]) {
    it(`reads text, integers and decimals (${small ? 'mini stream' : 'regular sectors'})`, () => {
      const [sheet] = readXls(xlsFile('Precinct Results', cells.rows, { small }));
      expect(sheet!.name).toBe('Precinct Results');
      expect(sheet!.rows).toEqual(cells.rows);
    });
  }

  it('joins a shared string split across a CONTINUE record, with a new character width', () => {
    const [sheet] = readXls(xlsFile('S', [['Straddling the record boundary', 'next']], { splitFirstStringAt: 5 }));
    expect(sheet!.rows[0]).toEqual(['Straddling the record boundary', 'next']);
  });

  it('reads RK numbers, singly and in a MULRK run', () => {
    const [sheet] = readXls(xlsFile('S', [[1, 2, 536870911]], { mulrk: true }));
    expect(sheet!.rows[0]).toEqual([1, 2, 536870911]);
  });

  it('refuses a formula cell instead of dropping its value', () => {
    expect(() => readXls(xlsFile('S', [['x']], { formula: true }))).toThrow(/formula/);
  });

  it('reads the stored result of a formula cell only when asked to', () => {
    const file = xlsFile('S', [['a', 'b']], {
      formulas: [{ r: 1, c: 0, result: 2078688 }, { r: 1, c: 1, result: 'Total' }, { r: 2, c: 0, result: 0.5 }, { r: 2, c: 1, result: '' }],
    });
    expect(() => readXls(file)).toThrow(/formula/);
    expect(readXls(file, { formulaResults: true })[0]!.rows).toEqual([['a', 'b'], [2078688, 'Total'], [0.5, '']]);
  });

  it('refuses a formula whose stored result is a boolean or an error', () => {
    for (const special of [1, 2] as const) {
      const file = xlsFile('S', [['a']], { formulas: [{ r: 1, c: 0, result: { special } }] });
      expect(() => readXls(file, { formulaResults: true })).toThrow(/boolean or error/);
    }
  });

  it('rejects a file that is not .xls', () => {
    expect(() => readXls(Buffer.from('plain text, not a compound file at all'))).toThrow(/Not an \.xls/);
  });
});

describe('xlsx reader', () => {
  it('reads shared strings, entities, numbers and gaps, with prefixed tags', () => {
    const [a, b] = readXlsx(
      xlsxFile([
        { name: 'One & two', rows: [['Name "N" & co', undefined, 5], [], ['x', 'two\nlines']] },
        { name: 'Second', rows: [[42]] },
      ]),
    );
    expect(a!.name).toBe('One & two');
    expect(a!.rows[0]).toEqual(['Name "N" & co', undefined, 5]);
    expect(a!.rows[2]).toEqual(['x', 'two\nlines']);
    expect(b!.rows).toEqual([[42]]);
  });

  it('rejects a zip without a workbook', () => {
    expect(() => readXlsx(xlsxFile([], { broken: true }))).toThrow(/missing/);
  });
});

describe('Alabama adapter', () => {
  const m = map('al-sos-2026', 'AL', 'GOVERNOR');
  const pad = (s: string) => s.padEnd(30, ' ');
  const county = (label: string, a: [number, number], b: [number, number]) => ({
    label,
    rows: [
      ['Contest Title', 'Party', 'Candidate', 'P1', 'ABSENTEE'],
      [pad('BALLOTS CAST - TOTAL'), '   ', pad('Ballots Cast - Total'), 99, 9],
      [pad('GOVERNOR'), 'DEM', pad('Cand A'), ...a],
      [pad('GOVERNOR'), 'REP', pad('Cand B'), ...b],
      [pad('GOVERNOR'), 'NON', pad('Write-In'), 1, 0],
      [pad('GOVERNOR'), '   ', pad('Over Votes'), 4, 0],
      [pad('GOVERNOR'), '   ', pad('Under Votes'), 5, 1],
      [pad('LIEUTENANT GOVERNOR'), 'DEM', pad('Cand C'), 50, 1],
    ],
  });
  const exp = (c: string, name: string, party: string, votes: number) => ['1', 'T', '01', c, '9', 'GOVERNOR', '1', name, votes, party];
  const files: AlFiles = {
    counties: [county('AUTAUGA', [10, 2], [20, 3]), county('ST. CLAIR', [30, 4], [40, 5])],
    exportRows: [
      ['Election Code', 'Election Title', 'County Code', 'County Name', 'Contest Code', 'Contest Title', 'Candidate Number', 'Candidate Name', 'Votes', 'Party Code'],
      exp('Autauga', 'Cand A', 'DEM', 12), exp('St. Clair', 'Cand A', 'DEM', 34),
      exp('Autauga', 'Cand B', 'REP', 23), exp('St. Clair', 'Cand B', 'REP', 45),
      exp('Autauga', 'Write-In', 'NON', 1), exp('St. Clair', 'Write-In', 'NON', 1),
    ],
  };

  it('sums precinct columns per county, drops over and under votes, and checks against the export', () => {
    const { race, votes } = check(alRows(files, m, xw), m, ['01001', '01115']);
    expect(votes).toEqual({ 'Cand A': [12, 34], 'Cand B': [23, 45] });
    expect(race.other_votes).toEqual([1, 1]);
    expect(race.total_votes).toEqual([36, 80]);
  });

  it('fails Tier 1 when a county file is missing', () => {
    const res = alRows({ ...files, counties: [files.counties[0]!] }, m, xw);
    const race = buildRace(m.race_id, ['01001'], res.rows);
    expect(() => tier1(race, buildRace(m.race_id, [STATEWIDE_UNIT], res.statewide))).toThrow(/FAILED/);
  });

  it('rejects an unexpected header, a repeated candidate row and an unknown contest', () => {
    const bad = { label: 'AUTAUGA', rows: [['Contest', 'Party', 'Candidate', 'P1']] };
    expect(() => alRows({ ...files, counties: [bad] }, m, xw)).toThrow(/unexpected header/);
    const c = county('AUTAUGA', [1, 1], [1, 1]);
    expect(() => alRows({ ...files, counties: [{ ...c, rows: [...c.rows, c.rows[2]!] }] }, m, xw)).toThrow(/Repeated/);
    expect(() => alRows(files, map('al-sos-2026', 'AL', 'MAYOR'), xw)).toThrow(/no rows/);
  });
});

describe('California adapter', () => {
  const m = map('ca-sos-2026', 'CA', 'Governor');
  const entry = (where: string, a: string, b: string) => ({
    raceTitle: `Governor - ${where}`,
    Reporting: '100% (1 of 1) precincts reporting',
    candidates: [{ Name: 'Cand A', Party: 'Dem', Votes: a }, { Name: 'Cand B', Party: 'Rep', Votes: b }],
  });
  const json = JSON.stringify([entry('Statewide Results', '1,100', '30'), entry('Alameda County Results', '1,000', '10'), entry('San Francisco County Results', '100', '20')]);

  it('reads county results and the statewide result, with thousands separators', () => {
    const { race, votes } = check(caRows(json, m, xw), m, ['06001', '06075']);
    expect(votes).toEqual({ 'Cand A': [1000, 100], 'Cand B': [10, 20] });
    expect(race.candidates.map((c) => c.group)).toEqual(['D', 'R']);
  });

  it('rejects a result of another contest, an unknown county and a missing statewide row', () => {
    expect(() => caRows(json, map('ca-sos-2026', 'CA', 'Treasurer'), xw)).toThrow(/unexpected result/);
    expect(() => caRows(JSON.stringify([entry('Statewide Results', '1', '1'), entry('Nowhere County Results', '1', '1')]), m, xw)).toThrow(/Unmatched/);
    expect(() => caRows(JSON.stringify([entry('Alameda County Results', '1', '1')]), m, xw)).toThrow(/no statewide/);
  });
});

describe('Delaware adapter', () => {
  const m = map('de-doe-2026', 'DE', 'Governor');
  const entry = (name: string, party: string, o: Record<string, number | string> = {}) => ({
    'Contest Title': 'Governor', 'Candidate Name': name, 'Party Name': party,
    Wilmington: '1,000', 'Rest of New Castle': 50, 'New Castle': 1050, Kent: 20, Sussex: 30, State: 1100, ...o,
  });

  it('uses New Castle (not its two parts again), Kent and Sussex, and maps party names', () => {
    const json = '﻿' + JSON.stringify([entry('CAND A', 'Democratic Party'), entry('CAND B', 'Republican Party')]);
    const { race, votes } = check(deRows(json, m, xw), m, ['10001', '10003', '10005']);
    expect(votes['CAND A']).toEqual([20, 1050, 30]);
    expect(race.candidates.map((c) => c.party)).toEqual(['DEM', 'REP']);
  });

  it('rejects a New Castle column that does not equal its parts', () => {
    expect(() => deRows(JSON.stringify([entry('CAND A', 'Democratic Party', { 'New Castle': 1 })]), m, xw)).toThrow(/do not add up/);
  });
});

describe('results-site export adapter (Nebraska, New Mexico, South Dakota)', () => {
  const m = map('sd-sos-2026', 'SD', 'Governor and Lieutenant Governor');
  const csv =
    'RaceID,RaceName,PartyCode,CandidateName,CandidateVotes,PrecinctsReporting\n' +
    '12,"Governor and  Lieutenant Governor","REP","Cand  B ",30,="2/2",\n' +
    '12,"Governor and  Lieutenant Governor","DEM","Cand A",11,="2/2",\n' +
    '123,"Auditor","REP","Cand C",5,="2/2",\n';
  const sheet = (name: string, body: (string | number)[][], header = ['Cand A', 'Cand  B']): Sheet => ({
    name,
    rows: [['2026 Unofficial'], [], ['Governor', 'County', ...header], ...body.map((r) => ['', ...r])],
  });
  const body = [['Brookings', 1, 10], ['Brown (Vote Center)', '10', 20], ['TOTALS', 11, 30]];
  const sheets = [sheet('123Auditor', [['TOTALS', 0, 0]]), sheet('Total12Governor', body), sheet('Absentee12Governor', body)];

  it('takes the contest sheet by id, party and statewide totals from the CSV, and skips the TOTALS row', () => {
    const { race, votes } = check(resultsExportRows(sheets, csv, m, xw), m, ['46011', '46013']);
    expect(votes).toEqual({ 'Cand A': [1, 10], 'Cand B': [10, 20] });
    expect(race.candidates.map((c) => c.party)).toEqual(['DEM', 'REP']);
  });

  it('rejects a cut-off sheet, differing candidates, an unknown county and a repeated county', () => {
    const only = (s: Sheet) => resultsExportRows([s], csv, m, xw);
    expect(() => only(sheet('12G', body.slice(0, 2)))).toThrow(/TOTALS/);
    expect(() => only(sheet('12G', body, ['Cand A', 'Other']))).toThrow(/candidates differ/);
    expect(() => only(sheet('12G', [['Nowhere', 1, 1], ['TOTALS', 1, 1]]))).toThrow(/Unmatched/);
    expect(() => only(sheet('12G', [body[0]!, body[0]!, body[2]!]))).toThrow(/Repeated/);
  });

  it('rejects a contest name that is absent, and a spreadsheet name with no totals file', () => {
    expect(() => resultsExportRows(sheets, csv, map('sd-sos-2026', 'SD', 'Mayor'), xw)).toThrow(/0 contests/);
    expect(totalsFileFor('federal-by-county.xlsx')).toBe('federal-totals.csv');
    expect(() => totalsFileFor('other.xlsx')).toThrow(/Unexpected/);
  });
});

describe('Vermont adapter', () => {
  const m = map('vt-sos-2026', 'VT', 'GOVERNOR');
  const election = JSON.stringify({
    electionDetails: { isOfficial: true },
    townDistricts: [{ townId: 1, countyName: 'ADDISON' }, { townId: 2, countyName: 'CHITTENDEN' }, { townId: 2, countyName: 'CHITTENDEN' }],
  });
  const place = (tid: number, send: string, a: number, b: number, writeIns: number[], blank = 2) => ({
    tid, tn: `Town ${tid}`, repd: 'R', send,
    sc: a + b + writeIns.reduce((s, v) => s + v, 0) + blank + 1, bv: blank, sv: 1,
    rc: [{ cn: 'CAND A', pn: 'DEM/PROG', vc: a }, { cn: 'CAND B', pn: 'REPUBLICAN', vc: b }],
    wc: writeIns.map((vc) => ({ vc })),
  });
  const results = (places: unknown[]) => JSON.stringify({ d: [{ o: [{ on: 'GOVERNOR', vf: 1, cs: places }] }] });
  const places = [place(0, '', 60, 70, [3, 2], 6), place(1, 'x', 10, 20, [1, 1]), place(2, 'x', 20, 20, [1]), place(2, 'y', 30, 30, [2])];

  it('rolls town parts up to counties, sums every write-in line, and keeps the statewide entry for Tier 1', () => {
    const { race, votes } = check(vtRows(election, results(places), m, xw), m, ['50001', '50007']);
    expect(votes).toEqual({ 'CAND A': [10, 50], 'CAND B': [20, 50] });
    expect(race.other_votes).toEqual([2, 3]);
    expect(race.candidates.map((c) => [c.party, c.group])).toEqual([['DEM', 'D'], ['REP', 'R']]);
  });

  it('rejects ballots that do not reconcile, a town with no county, and a repeated town part', () => {
    expect(() => vtRows(election, results([{ ...places[0]!, sc: 1 }]), m, xw)).toThrow(/accounted for/);
    expect(() => vtRows(election, results([places[0], place(9, 'x', 1, 1, [])]), m, xw)).toThrow(/Unmatched/);
    expect(() => vtRows(election, results([places[0], places[1], places[1]]), m, xw)).toThrow(/Repeated/);
  });
});

describe('party words', () => {
  it('rewrites only the words the shared table does not know', () => {
    expect(partyWords('Democratic Party')).toBe('DEM');
    expect(partyWords('REPUBLICAN')).toBe('REP');
    expect(partyWords('DEMOCRATIC/REPUBLICAN')).toBe('DEM/REP');
    expect(partyWords('INDEPENDENT')).toBe('IND');
    expect(partyWords('Independent Party of Delaware')).toBe('INDEPENDENT PARTY OF DELAWARE');
    expect(partyWords('PEACE AND JUSTICE')).toBe('PEACE AND JUSTICE');
  });
});
