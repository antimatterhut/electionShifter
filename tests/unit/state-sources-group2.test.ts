import { describe, expect, it } from 'vitest';
import { Crosswalk } from '../../pipeline/crosswalk.ts';
import type { Unit } from '../../pipeline/geo.ts';
import { readXlsx } from '../../pipeline/lib/xlsx.ts';
import { buildRace } from '../../pipeline/normalize.ts';
import { dcRows } from '../../pipeline/sources/dc-boe.ts';
import { hiCandidate, hiRows, hiTable } from '../../pipeline/sources/hi-oe.ts';
import { kyRows } from '../../pipeline/sources/ky-sbe.ts';
import { maRows, maTowns } from '../../pipeline/sources/ma-sos.ts';
import { mtRows, orRows } from '../../pipeline/sources/mt-or-export.ts';
import { ndRows, type NdFiles } from '../../pipeline/sources/nd-sos.ts';
import { nhRows } from '../../pipeline/sources/nh-sos.ts';
import { wvRows } from '../../pipeline/sources/wv-sos.ts';
import { wyRows } from '../../pipeline/sources/wy-sos.ts';
import { STATEWIDE_UNIT, type AdapterResult, type RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete, tier1 } from '../../pipeline/validate.ts';
import { xlsxFile } from './state-fixtures.ts';

// Phase 17: one small fixture per state file format.

const unit = (unit_id: string, state_po: string, name: string): Unit => ({
  unit_id, state_po, name, kind: 'county', geo_key: unit_id, valid_from: '2025c', valid_to: '',
});
const xw = new Crosswalk(
  [
    unit('11001', 'DC', 'District of Columbia'),
    unit('15001', 'HI', 'Hawaii'), unit('15009', 'HI', 'Maui'),
    unit('21001', 'KY', 'Adair'), unit('21003', 'KY', 'Allen'),
    unit('25001', 'MA', 'Barnstable'), unit('25011', 'MA', 'Franklin'),
    unit('30001', 'MT', 'Beaverhead'), unit('30049', 'MT', 'Lewis and Clark'),
    unit('33001', 'NH', 'Belknap'), unit('33003', 'NH', 'Carroll'),
    unit('38001', 'ND', 'Adams'), unit('38003', 'ND', 'Barnes'),
    unit('41001', 'OR', 'Baker'), unit('41003', 'OR', 'Benton'),
    unit('54001', 'WV', 'Barbour'), unit('54003', 'WV', 'Berkeley'),
    unit('56001', 'WY', 'Albany'), unit('56003', 'WY', 'Big Horn'),
  ],
  [
    { source_id: 'hi-oe-2026', state_po: 'HI', source_label: '01-01', unit_id: '15001' },
    { source_id: 'hi-oe-2026', state_po: 'HI', source_label: '01-02', unit_id: '15001' },
    { source_id: 'hi-oe-2026', state_po: 'HI', source_label: '13-01', unit_id: '15009' },
    { source_id: 'mt-sos-2026', state_po: 'MT', source_label: 'Lewis & Clark', unit_id: '30049' },
  ],
);

const map = (source_id: string, state_po: string, source_contest: string): RaceMapRow =>
  ({ source_id, state_po, source_contest, race_id: `2026-${state_po}-governor-gen`, source_file: 'f' }) as RaceMapRow;

/** Build the race and its statewide rows, check completeness and Tier 1, and return votes by candidate name. */
function check(res: AdapterResult, m: RaceMapRow, units: string[]) {
  const race = buildRace(m.race_id, units, res.rows);
  assertComplete(race);
  tier1(race, buildRace(m.race_id, [STATEWIDE_UNIT], res.statewide));
  const votes = Object.fromEntries(race.candidates.map((c, i) => [c.name, race.votes[i]]));
  const groups = Object.fromEntries(race.candidates.map((c) => [c.name, c.group]));
  return { race, votes, groups };
}
const sheets = (rows: (string | number | undefined)[][], name = 'S') => readXlsx(xlsxFile([{ name, rows }]));

describe('Wyoming side-by-side summary sheet', () => {
  const sheet = sheets([
    [undefined, 'Statewide Candidates Official Summary'],
    [],
    [undefined, 'Governor', undefined, undefined, undefined, undefined, 'State Auditor'],
    [undefined, 'Cand\r\nOne (R)', 'Cand Two (C)', 'Write-Ins', 'Overvotes', 'Undervotes', 'Cand Three (D)', 'Write-Ins', 'Overvotes', 'Undervotes'],
    ['Albany', 10, 3, 1, 9, 9, 7, 0, 9, 9],
    ['Big Horn', 20, 4, 2, 9, 9, 8, 1, 9, 9],
    ['Total', 30, 7, 3, 18, 18, 15, 1, 18, 18],
  ])[0]!.rows;
  const m = map('wy-sos-2026', 'WY', 'Governor');

  it('takes only the named contest, with party tags removed and over and under votes left out', () => {
    const { race, votes, groups } = check(wyRows(sheet, m, xw), m, ['56001', '56003']);
    expect(votes).toEqual({ 'Cand One': [10, 20], 'Cand Two': [3, 4] });
    expect(groups['Cand One']).toBe('R');
    expect(race.other_votes).toEqual([1, 2]);
  });

  it('ends the last contest at the end of the row', () => {
    const last = map('wy-sos-2026', 'WY', 'State Auditor');
    expect(check(wyRows(sheet, last, xw), last, ['56001', '56003']).votes).toEqual({ 'Cand Three': [7, 8] });
  });

  it('refuses a candidate column without a party, and a sheet without its Total row', () => {
    const bad = sheet.map((r) => r && [...r]);
    bad[3]![2] = 'Cand Two';
    expect(() => wyRows(bad, m, xw)).toThrow(/no party/);
    expect(() => wyRows(sheet.slice(0, 6), m, xw)).toThrow(/cut short/);
  });
});

describe('New Hampshire county summary', () => {
  const sheet = sheets([
    [undefined, 'State of New Hampshire - General Election'],
    ['November 03, 2026', 'Governor'],
    ['Summary By Counties', 'Cand One, d', 'Cand Two, Jr., r', undefined, 'Write-Ins'],
    ['Belknap', 10, 20, undefined, 1],
    ['Carroll', 30, 40, undefined, 2],
    ['TOTALS', 40, 60, undefined, 3],
  ])[0]!.rows;
  const m = map('nh-sos-2026', 'NH', 'Governor');

  it('reads the party letter after the last comma and skips the empty column', () => {
    const { race, votes, groups } = check(nhRows(sheet, m, xw), m, ['33001', '33003']);
    expect(votes).toEqual({ 'Cand One': [10, 30], 'Cand Two, Jr.': [20, 40] });
    expect(groups).toEqual({ 'Cand One': 'D', 'Cand Two, Jr.': 'R' });
    expect(race.other_votes).toEqual([1, 2]);
  });

  it('refuses a spreadsheet for another office', () => {
    expect(() => nhRows(sheet, { ...m, source_contest: 'United States Senator' }, xw)).toThrow(/not headed/);
  });
});

describe('Montana export', () => {
  const tabs = sheets(
    [
      ['2026 Unofficial General Election Results'],
      [],
      ['GOVERNOR', 'County', 'CAND ONE\r\nDemocrat', 'CAND TWO\r\nRepublican'],
      [undefined, 'Beaverhead', 1, 2],
      [undefined, 'Lewis & Clark', 3, 4],
      [undefined, 'TOTALS', 4, 6],
    ],
    '04069GOVERNOR',
  );
  const m = map('mt-sos-2026', 'MT', 'GOVERNOR');

  it('reads name and party from the header cell and uses the TOTALS row as the statewide row', () => {
    const { votes, groups } = check(mtRows(tabs, m, xw), m, ['30001', '30049']);
    expect(votes).toEqual({ 'CAND ONE': [1, 3], 'CAND TWO': [2, 4] });
    expect(groups).toEqual({ 'CAND ONE': 'D', 'CAND TWO': 'R' });
  });

  it('needs exactly one sheet for the contest', () => {
    expect(() => mtRows(tabs, { ...m, source_contest: 'AUDITOR' }, xw)).toThrow(/0 tabs/);
    expect(() => mtRows([...tabs, ...tabs], m, xw)).toThrow(/2 tabs/);
  });
});

describe('Oregon export', () => {
  const tabs = sheets(
    [
      ['2026 Unofficial General Election Results'],
      ['Governor', 'County', 'CountyID', 'Cand Two', 'Cand One', 'Write-in'],
      [undefined, 'Baker', '20 ', 2, 1, 5],
      [undefined, 'Benton', '13 ', 4, 3, 6],
      [undefined, 'TOTALS', undefined, 6, 4, 11],
    ],
    '300 Governor',
  );
  const csv = [
    'ContestID,ContestName,NominatingParty,CandidateName,CandidateVotes',
    '300,"Governor","","Write-in",11,',
    '300,"Governor","Democrat, Working Families","Cand One",4,',
    '300,"Governor","Republican, Libertarian","Cand Two",6,',
  ].join('\n');
  const m = map('or-sos-2026', 'OR', 'Governor');

  it('takes the first recognized nominating party and the statewide votes from the CSV', () => {
    const res = orRows(tabs, csv, m, xw);
    const { race, votes, groups } = check(res, m, ['41001', '41003']);
    expect(votes).toEqual({ 'Cand One': [1, 3], 'Cand Two': [2, 4] });
    expect(groups).toEqual({ 'Cand One': 'D', 'Cand Two': 'R' });
    expect(race.other_votes).toEqual([5, 6]);
    expect(res.statewide.map((r) => r.votes).sort((a, b) => a! - b!)).toEqual([4, 6, 11]);
  });

  it('refuses a candidate missing from either file', () => {
    expect(() => orRows(tabs, csv.replace('"Cand One",4', '"Other",4'), m, xw)).toThrow(/not in the totals file/);
    expect(() => orRows(tabs, `${csv}\n300,"Governor","","Extra",0,`, m, xw)).toThrow(/candidates differ/);
  });
});

describe('Massachusetts town CSV and county pages', () => {
  const page = (towns: string[]) =>
    `<tr class="total"><td>County Totals</td></tr>${towns
      .map((t, i) => `<tr id="locality-id-${i}" class="m_item">\n<td class="text locality" colspan="3"><a class="label" href="javascript:void(0);" >${t}</a></td></tr>`)
      .join('\n')}`;
  const counties = new Map([['Barnstable', maTowns(page(['Bourne', 'E. Town']))], ['Franklin', maTowns(page(['Ashfield']))]]);
  const csv = [
    'City/Town,,,"Cand One","Cand Two","Cand Three","All Others",Blanks,"Total Votes Cast"',
    ',,,Democratic,Republican,Unenrolled',
    'Ashfield,,,"1,000",2,3,4,5,"1,014"',
    'Bourne,,,10,20,30,1,0,61',
    '"E. Town",,,1,2,3,0,1,7',
    'TOTALS,,,"1,011",24,36,5,6,"1,082"',
  ].join('\n');
  const m = map('ma-sos-2026', 'MA', 'Governor');

  it('lists the towns of a county page', () => {
    expect(counties.get('Barnstable')).toEqual(['Bourne', 'E. Town']);
  });

  it('sums towns into counties, counts All Others as write-ins and drops blanks', () => {
    const { race, votes, groups } = check(maRows(csv, counties, m, xw), m, ['25001', '25011']);
    expect(votes).toEqual({ 'Cand One': [11, 1000], 'Cand Two': [22, 2], 'Cand Three': [33, 3] });
    expect(groups).toEqual({ 'Cand One': 'D', 'Cand Two': 'R', 'Cand Three': 'O' });
    expect(race.candidates.find((c) => c.name === 'Cand One')!.party).toBe('DEM');
    expect(race.other_votes).toEqual([1, 4]);
    expect(race.total_votes).toEqual([67, 1009]);
  });

  it('refuses a row that does not add up, a town on no county page, and a county town with no row', () => {
    expect(() => maRows(csv.replace('Bourne,,,10', 'Bourne,,,11'), counties, m, xw)).toThrow(/do not add up/);
    expect(() => maRows(csv.replace('Bourne', 'Nowhere'), counties, m, xw)).toThrow(/on no county page/);
    expect(() => maRows(csv.replace(/\nBourne[^\n]*/, ''), counties, m, xw)).toThrow(/no row for Bourne/);
  });
});

describe('North Dakota results service', () => {
  const tally = (a: number, b: number) => ({ totalVotes: a + b, choices: [{ choiceID: '1', totalVotes: a }, { choiceID: '9', totalVotes: b }], writeInChoices: [] });
  const files = (): NdFiles => ({
    election: { response: { districts: { counties: { '38001': { locationName: 'Adams' }, '38003': { locationName: 'Barnes' } } } } },
    contests: {
      response: {
        contests: { '7': { contestName: 'Attorney General', voteFor: 1, choices: { '1': { name: 'Cand  One ', partyID: 'DEM' }, '9': { name: '  write-in ', partyID: 'NON' } } } },
      },
    },
    results: { response: { contests: { '7': { ...tally(30, 3), locations: { '38001': tally(10, 1), '38003': tally(20, 2) } } } } },
  });
  const m = map('nd-sos-2026', 'ND', 'Attorney General');

  it('joins results to candidate and county names and sends write-ins to other votes', () => {
    const { race, votes } = check(ndRows(files(), m, xw), m, ['38001', '38003']);
    expect(votes).toEqual({ 'Cand One': [10, 20] });
    expect(race.other_votes).toEqual([1, 2]);
  });

  it('refuses votes that do not add up and an unknown county id', () => {
    const wrong = files();
    wrong.results.response.contests['7']!.locations['38001']!.totalVotes = 99;
    expect(() => ndRows(wrong, m, xw)).toThrow(/do not add up/);
    const unknown = files();
    delete unknown.election.response.districts.counties['38003'];
    expect(() => ndRows(unknown, m, xw)).toThrow(/unknown county id/);
  });
});

describe('DC precinct CSV and citywide report', () => {
  const head = 'ContestName,PrecinctNumber,Candidate,Party,Votes';
  const csv = [head, 'MAYOR,1,DEM Cand One,DEM,5', 'MAYOR,1,Write-in,NPN,1', 'MAYOR,1,OVER VOTES,DEM,9', 'MAYOR,2,DEM Cand One,DEM,7', 'MAYOR,2,Write-in,NPN,0', 'CHAIR,1,DEM Other,DEM,3'].join('\n');
  const entry = (c: string, p: string, v: number) => `<ElectionDataExportViewModel><Candidate>${c}</Candidate><Party>${p}</Party><Votes>${v}</Votes></ElectionDataExportViewModel>`;
  const xml = `<ContestDataExportViewModel><ContestName>MAYOR</ContestName>${entry('DEM Cand One', 'DEM', 12)}${entry('Write-in', 'NPN', 1)}${entry('UNDER VOTES', 'DEM', 4)}</ContestDataExportViewModel>`;
  const m = map('dc-boe-2026', 'DC', 'MAYOR');

  it('sums precincts into the one unit, strips the party tag and leaves over and under votes out', () => {
    const { race, votes } = check(dcRows(csv, xml, m, xw), m, ['11001']);
    expect(votes).toEqual({ 'Cand One': [12] });
    expect(race.other_votes).toEqual([1]);
  });

  it('refuses a repeated precinct row', () => {
    expect(() => dcRows(`${csv}\nMAYOR,1,DEM Cand One,DEM,5`, xml, m, xw)).toThrow(/Repeated row/);
  });
});

describe('West Virginia reports', () => {
  const method = (name: string, a: number, b: number) =>
    `<VoteType name="${name}" votes="${a + b}"><County name="Barbour" votes="${a}" /><County name="Berkeley" votes="${b}" /></VoteType>`;
  const xml = `<ElectionResult><Contest key="1" text="U.S. SENATOR" voteFor="1"><ParticipatingCounties><County name="Barbour" /></ParticipatingCounties><VoteType name="Undervotes" votes="0" /><Choice key="1" text="CAND &quot;C&quot; ONE" totalVotes="10">${method('Absentee', 1, 2)}${method('Election Day', 3, 4)}</Choice></Contest></ElectionResult>`;
  const csv = '"contest name","choice name","party name","total votes"\n"U.S. SENATOR (Vote For 1)","CAND ""C"" ONE","DEM",10';
  const m = map('wv-sos-2026', 'WV', 'U.S. SENATOR');

  it('sums the vote methods by county and takes party and statewide votes from the summary', () => {
    const { votes, groups } = check(wvRows(xml, csv, m, xw), m, ['54001', '54003']);
    expect(votes).toEqual({ 'CAND "C" ONE': [4, 6] });
    expect(groups['CAND "C" ONE']).toBe('D');
  });

  it('refuses a vote method whose counties do not add up', () => {
    expect(() => wvRows(xml.replace('name="Absentee" votes="3"', 'name="Absentee" votes="4"'), csv, m, xw)).toThrow(/do not add up/);
  });
});

describe('Kentucky results pages', () => {
  const row = (party: string, name: string, votes: string, extra = '') =>
    `<div class="divTableRow resultTableRow${extra ? ' collapsible" style="display:none' : ''}" partyid="${party}">\n<div class="divTableCell candidateCell">\n ${name}\n </div>\n<div class="divTableCell barCell"></div>\n<div class="divTableCell dataCell">\n ${votes} - 5% of reported votes\n </div>\n</div>`;
  const table = (head: string, rows: string) => `<div class="divTableHeading"><div class="divTableHeadRow"><div class="divTableHeadCell" style="width:60%">${head}</div></div></div><div class="divTableBody">${rows}</div>`;
  const county = `<h3 style="x">SENATOR</h3>${table('Adair', row('2', 'Cand R', '4,000') + row('1', 'Cand &quot;D&quot;', '7'))}${table('Allen', row('2', 'Cand R', '1') + row('1', 'Cand &quot;D&quot;', '2'))}`;
  const statewide = table('SENATOR<span></span>', row('2', 'Cand R', '4,001') + row('1', 'Cand &quot;D&quot;', '9', 'hidden')) + table('OTHER', row('2', 'Nobody', '1'));
  const m = map('ky-sbe-2026', 'KY', 'SENATOR');

  it('reads every county table and the statewide table, including rows hidden behind "Show All"', () => {
    const { votes, groups } = check(kyRows(county, statewide, m, xw), m, ['21001', '21003']);
    expect(votes).toEqual({ 'Cand "D"': [7, 2], 'Cand R': [4000, 1] });
    expect(groups).toEqual({ 'Cand "D"': 'D', 'Cand R': 'R' });
  });

  it('refuses an unknown party number and a page for another contest', () => {
    expect(() => kyRows(county.replace('partyid="2"', 'partyid="55"'), statewide, m, xw)).toThrow(/party number 55/);
    expect(() => kyRows(county, statewide, { ...m, source_contest: 'OTHER' }, xw)).toThrow(/county page is for/);
  });
});

describe('Hawaii precinct and summary text files', () => {
  const ticket = '"(D) ONE, Cand\r\nFor GOVERNOR\r\nMATE, Run\r\nFor LIEUTENANT GOVERNOR"';
  const detail = [
    'Column1\tColumn2',
    '#FormatVersion 1',
    '"#""Precinct_Name"""\tSplit_Name\tprecinct_splitId\tContest_title\tCandidate_name\tMail votes\tIn-Person votes',
    `01-01\t\t1\tGovernor\t${ticket}\t10\t1`,
    `01-01\tVSC\t2\tGovernor\t${ticket}\t0\t2`,
    `01-02\t\t3\tGovernor\t${ticket}\t20\t0`,
    `13-01\t\t4\tGovernor\t${ticket}\t5\t5`,
    '13-01\t\t4\tQuestion\tYES\t9\t9',
  ].join('\n');
  const summary = ['#FormatVersion 1', '#Contest ID\tContest Title\tCandidate Name\tTotal Votes', `43\tGovernor\t${ticket}\t43`].join('\n');
  const m = map('hi-oe-2026', 'HI', 'Governor');

  it('writes a ticket as both names with the party tag removed', () => {
    expect(hiCandidate('(D) ONE, Cand\r\nFor GOVERNOR\r\nMATE, Run\r\nFor LIEUTENANT GOVERNOR')).toEqual({ name: 'ONE, Cand / MATE, Run', party: 'D' });
    expect(hiCandidate('(R) SOLO, Name')).toEqual({ name: 'SOLO, Name', party: 'R' });
    expect(() => hiCandidate('SOLO, Name')).toThrow(/party tag/);
    expect(() => hiCandidate('(D) A\r\nB\r\nC')).toThrow(/ticket layout/);
  });

  it('sums mail and in-person votes over precincts and their splits by the alias table', () => {
    const res = hiRows(hiTable(detail, 'Contest_title'), hiTable(summary, 'Contest Title'), m, xw);
    expect(check(res, m, ['15001', '15009']).votes).toEqual({ 'ONE, Cand / MATE, Run': [33, 10] });
  });

  it('refuses a precinct with no alias row', () => {
    const rows = hiTable(detail.replace('01-02', '99-99'), 'Contest_title');
    expect(() => hiRows(rows, hiTable(summary, 'Contest Title'), m, xw)).toThrow(/Unmatched geography label "99-99"/);
  });
});
