import { describe, expect, it } from 'vitest';
import { Crosswalk } from '../../pipeline/crosswalk.ts';
import type { Unit } from '../../pipeline/geo.ts';
import { buildRace } from '../../pipeline/normalize.ts';
import { akDistrictOf, akDoeAdapter, akSummaryRows } from '../../pipeline/sources/ak-doe.ts';
import type { RaceMapRow } from '../../pipeline/types.ts';

const unit = (unit_id: string, name: string): Unit => ({ unit_id, state_po: 'AK', name, kind: 'ak_house_district', geo_key: unit_id, valid_from: 'x', valid_to: '' });
const xw = new Crosswalk(
  [unit('02999', 'Not assigned to a district'), unit('02H01', 'District 1'), unit('02H02', 'District 2')],
  [{ source_id: 'ak-doe-2026', state_po: 'AK', source_label: 'HD99 Fed Overseas Absentee', unit_id: '02999' }],
);
const map = { source_id: 'ak-doe-2026', race_id: '2026-AK-x-gen', state_po: 'AK', source_contest: 'Office' } as RaceMapRow;

const HEAD = 'Precinct_name,Contest_title,candidate_name,Party_Code,total_ballots,total_votes,total_under_votes,total_over_votes,';
const line = (p: string, contest: string, cand: string, party: string, ballots: number, votes: number | string, under = 0, over = 0) =>
  [`"${p}"`, contest, cand, party, ballots, votes, under, over, ''].join(',');
const file = (...lines: string[]) => [HEAD, ...lines].join('\n') + '\n';
const both = (p: string, ballots: number, a: number | string, b: number, under = 0, over = 0) => [
  line(p, 'Office', 'Alpha', 'DEM/NON', ballots, a, under, over),
  line(p, 'Office', 'Beta', 'REP', ballots, b, under, over),
];

describe('Alaska precinct labels', () => {
  it('reads the district from precinct and district-ballot labels', () => {
    expect(akDistrictOf('01-600 Ketchikan No. 1')).toBe(1);
    expect(akDistrictOf('40-742 Somewhere')).toBe(40);
    expect(akDistrictOf('District 3 - Absentee')).toBe(3);
    expect(akDistrictOf('District 12 - Early Voting')).toBe(12);
    expect(akDistrictOf('District 7  - Question')).toBe(7); // the file writes two spaces here
  });

  it('does not guess at anything else', () => {
    for (const s of ['HD99 Fed Overseas Absentee', 'District 1', 'District District 1 ', 'District 1 - Mail', '1-600 X', '', 'Total']) {
      expect(akDistrictOf(s), s).toBeNull();
    }
  });
});

describe('Alaska adapter', () => {
  const rows = file(
    ...both('01-600 Town', 20, 10, 5, 3, 1),
    ...both('District 1 - Absentee', 10, 6, 4),
    ...both('District 2  - Question', 8, 1, 2, 5),
    ...both('HD99 Fed Overseas Absentee', 3, 2, 0),
    line('01-600 Town', 'Other Office', 'Gamma', 'REP', 20, 99),
    line('01-600 Town', 'House District 1', 'Delta', 'REP', 20, 9),
  );

  it('sums a district over its precinct and district-ballot rows, derives write-ins, keeps HD99 apart', () => {
    const res = akDoeAdapter(rows, map, xw);
    const race = buildRace(map.race_id, ['02999', '02H01', '02H02'], res.rows);
    expect(race.candidates.map((c) => [c.name, c.group, c.party])).toEqual([['Alpha', 'D', 'DEM'], ['Beta', 'R', 'REP']]);
    expect(race.votes).toEqual([[2, 16, 1], [0, 9, 2]]);
    expect(race.other_votes).toEqual([1, 1, 0]); // 02999: 3-2; 02H01: (20-3-1-15)+(10-10); 02H02: 8-5-3
    expect(race.total_votes).toEqual([3, 26, 3]);
  });

  it('throws on a label with no district and no alias', () => {
    expect(() => akDoeAdapter(file(...both('Somewhere else', 5, 1, 1)), map, xw)).toThrow(/Unmatched geography label/);
  });

  it('throws when a precinct votes in a different House district than its label says', () => {
    const bad = file(...both('01-600 Town', 5, 1, 1), line('01-600 Town', 'House District 2', 'Delta', 'REP', 5, 1));
    expect(() => akDoeAdapter(bad, map, xw)).toThrow(/does not say that district/);
  });

  it('throws on more votes than ballots, on a repeated row and on a missing contest', () => {
    expect(() => akDoeAdapter(file(...both('01-600 Town', 2, 2, 1)), map, xw)).toThrow(/more votes than ballots/);
    expect(() => akDoeAdapter(file(...both('01-600 Town', 9, 1, 1), ...both('01-600 Town', 9, 1, 1)), map, xw)).toThrow(/Repeated row/);
    expect(() => akDoeAdapter(file(line('01-600 Town', 'Else', 'Alpha', 'REP', 1, 1)), map, xw)).toThrow(/no rows for contest/);
  });

  it('keeps a suppressed value null, including the derived write-ins', () => {
    const res = akDoeAdapter(file(...both('01-600 Town', 9, '*', 1)), map, xw);
    const race = buildRace(map.race_id, ['02H01'], res.rows);
    expect(race.votes[0]).toEqual([null]);
    expect(race.other_votes).toEqual([null]);
    expect(race.total_votes).toEqual([null]);
  });

  it('reads the summary totals for one race as statewide rows', () => {
    const text = 'race_id,candidate,party,votes,source_file,note\n2026-AK-x-gen,Alpha,DEM,19,f,n\nother,Beta,REP,1,f,n\n';
    expect(akSummaryRows(text, '2026-AK-x-gen')).toEqual([{ race_id: '2026-AK-x-gen', unit_id: 'STATE', candidate: 'Alpha', party: 'DEM', votes: 19 }]);
  });
});
