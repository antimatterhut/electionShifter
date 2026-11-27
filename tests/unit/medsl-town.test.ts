import { describe, expect, it } from 'vitest';
import { Crosswalk } from '../../pipeline/crosswalk.ts';
import type { Unit } from '../../pipeline/geo.ts';
import { extractTownRows } from '../../pipeline/fetch/medsl-town.ts';
import { buildRace } from '../../pipeline/normalize.ts';
import { medslTownAdapter } from '../../pipeline/sources/medsl-town.ts';
import { candidateName } from '../../pipeline/sources/pushbuild.ts';
import type { RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete } from '../../pipeline/validate.ts';

const unit = (unit_id: string, state_po: string, name: string, kind: Unit['kind']): Unit => ({
  unit_id,
  state_po,
  name,
  kind,
  geo_key: kind === 'unallocated' ? '' : unit_id,
  valid_from: '2025c',
  valid_to: '',
});
const UNITS: Unit[] = [
  unit('09110', 'CT', 'Capitol', 'planning_region'),
  unit('09120', 'CT', 'Greater Bridgeport', 'planning_region'),
  unit('44001', 'RI', 'Bristol', 'county'),
  unit('44007', 'RI', 'Providence', 'county'),
  unit('44999', 'RI', 'Not assigned to a county', 'unallocated'),
];
const SRC = 'medsl-2024-town';
const xw = new Crosswalk(UNITS, [
  { source_id: SRC, state_po: 'CT', source_label: 'Hartford', unit_id: '09110' },
  { source_id: SRC, state_po: 'CT', source_label: 'Avon', unit_id: '09110' },
  { source_id: SRC, state_po: 'CT', source_label: 'Fairfield', unit_id: '09120' },
  { source_id: '*', state_po: 'RI', source_label: 'Barrington', unit_id: '44001' },
  { source_id: '*', state_po: 'RI', source_label: 'Providence', unit_id: '44007' },
  { source_id: '*', state_po: 'RI', source_label: 'Federal', unit_id: '44999' },
]);

const COLS = ['precinct', 'office', 'party_detailed', 'party_simplified', 'mode', 'votes', 'county_name', 'jurisdiction_name', 'jurisdiction_fips', 'candidate', 'district', 'year', 'stage', 'special', 'writein', 'state_po'];
interface R {
  town: string;
  precinct?: string;
  candidate: string;
  party?: string;
  mode?: string;
  votes: string;
  office?: string;
  writein?: string;
  state?: string;
}
const csv = (rows: R[]): string =>
  [
    COLS.join(','),
    ...rows.map((r) => {
      const p = r.party ?? 'DEMOCRAT';
      const v: Record<string, string> = {
        precinct: r.precinct ?? 'P1',
        office: r.office ?? 'US PRESIDENT',
        party_detailed: p,
        party_simplified: p === 'WORKING FAMILIES' ? 'OTHER' : p,
        mode: r.mode ?? 'TOTAL',
        votes: r.votes,
        county_name: 'X',
        jurisdiction_name: r.town,
        jurisdiction_fips: r.town,
        candidate: r.candidate,
        district: 'STATEWIDE',
        year: '2024',
        stage: 'GEN',
        special: 'FALSE',
        writein: r.writein ?? 'FALSE',
        state_po: r.state ?? 'CT',
      };
      return COLS.map((c) => v[c]).join(',');
    }),
  ].join('\n') + '\n';

const m = (state_po: string, office = 'president'): RaceMapRow => ({
  source_id: SRC,
  source_file: 'x.csv.gz',
  source_contest: office === 'president' ? 'US PRESIDENT' : 'US SENATE',
  race_id: `2024-${state_po}-${office}-gen`,
  year: '2024',
  election_date: '2024-11-05',
  state_po,
  office,
  office_label: 'x',
  seat: '',
  stage: 'gen',
  status: 'certified',
  as_of: 'x',
  source_label: 'x',
  method_note: '',
});

describe('medslTownAdapter', () => {
  it('adds towns to their planning region and applies the mode rule per precinct', () => {
    const text = csv([
      { town: 'HARTFORD', candidate: 'A', votes: '10' },
      { town: 'HARTFORD', candidate: 'A', mode: 'ABSENTEE', votes: '4' }, // sub-mode of a precinct that has TOTAL: ignored
      { town: 'AVON', candidate: 'A', mode: 'ABSENTEE', votes: '3' }, // precinct with no TOTAL row: modes are summed
      { town: 'AVON', candidate: 'A', mode: 'MACHINE COUNT', votes: '2' },
      { town: 'FAIRFIELD', candidate: 'A', votes: '7' },
    ]);
    const res = medslTownAdapter(text, m('CT'), xw);
    const race = buildRace('2024-CT-president-gen', ['09110', '09120'], res.rows);
    expect(race.votes[0]).toEqual([15, 7]);
  });

  it('sums the two party lines of one candidate (fusion) into one candidate', () => {
    const text = csv([
      { town: 'HARTFORD', candidate: 'CANDIDATE ONE', party: 'DEMOCRAT', votes: '10', office: 'US SENATE' },
      { town: 'HARTFORD', candidate: 'CANDIDATE ONE', party: 'WORKING FAMILIES', votes: '5', office: 'US SENATE' },
      { town: 'HARTFORD', candidate: 'CANDIDATE TWO', party: 'REPUBLICAN', votes: '8', office: 'US SENATE' },
      { town: 'FAIRFIELD', candidate: 'CANDIDATE ONE', party: 'DEMOCRAT', votes: '1', office: 'US SENATE' },
      { town: 'FAIRFIELD', candidate: 'CANDIDATE ONE', party: 'WORKING FAMILIES', votes: '1', office: 'US SENATE' },
      { town: 'FAIRFIELD', candidate: 'CANDIDATE TWO', party: 'REPUBLICAN', votes: '2', office: 'US SENATE' },
    ]);
    const res = medslTownAdapter(text, m('CT', 'us-senate'), xw);
    const race = buildRace('2024-CT-us-senate-gen', ['09110', '09120'], res.rows);
    expect(race.candidates.map((c) => c.name)).toEqual(['CANDIDATE ONE', 'CANDIDATE TWO']);
    expect(race.candidates[0]!.group).toBe('D');
    expect(race.votes[0]).toEqual([15, 2]);
    assertComplete(race);
  });

  it('puts the federal precinct in the unallocated unit; write-ins and total lines are not candidates', () => {
    const text = csv([
      { town: 'BARRINGTON', candidate: 'A', votes: '10', state: 'RI' },
      { town: 'PROVIDENCE', candidate: 'A', votes: '20', state: 'RI' },
      { town: 'FEDERAL', candidate: 'A', votes: '3', state: 'RI' },
      { town: 'FEDERAL', candidate: 'WRITE-IN', party: 'NONPARTISAN', votes: '1', writein: 'TRUE', state: 'RI' },
      { town: 'FEDERAL', candidate: 'TOTAL BALLOTS CAST', votes: '99', state: 'RI' },
      { town: 'FEDERAL', candidate: 'UNDERVOTES', votes: '9', state: 'RI' },
    ]);
    const res = medslTownAdapter(text, m('RI'), xw);
    const race = buildRace('2024-RI-president-gen', ['44001', '44007', '44999'], res.rows);
    expect(race.candidates).toHaveLength(1);
    expect(race.votes[0]).toEqual([10, 20, 3]);
    expect(race.other_votes).toEqual([0, 0, 1]);
  });

  it('a suppressed precinct value makes the region null, never a partial sum', () => {
    const text = csv([
      { town: 'HARTFORD', precinct: 'P1', candidate: 'A', votes: '10' },
      { town: 'AVON', precinct: 'P2', candidate: 'A', votes: '*' },
    ]);
    const res = medslTownAdapter(text, m('CT'), xw);
    expect(res.rows.find((r) => r.unit_id === '09110')!.votes).toBeNull();
    expect(res.suppressed).toEqual(['09110|A']);
  });

  it('an unmatched town is an error, not a guess', () => {
    expect(() => medslTownAdapter(csv([{ town: 'HARTFORT', candidate: 'A', votes: '1' }]), m('CT'), xw)).toThrow(/Unmatched geography label "HARTFORT"/);
  });

  it('a town missing from the source crosswalk is an error even if it is also an old county name', () => {
    const noFairfield = new Crosswalk(UNITS, [{ source_id: SRC, state_po: 'CT', source_label: 'Hartford', unit_id: '09110' }]);
    expect(() => medslTownAdapter(csv([{ town: 'FAIRFIELD', candidate: 'A', votes: '1' }]), m('CT'), noFairfield)).toThrow(/Unmatched/);
  });

  it('only President and Senate are supported', () => {
    expect(() => medslTownAdapter(csv([{ town: 'HARTFORD', candidate: 'A', votes: '1' }]), m('CT', 'governor'), xw)).toThrow(/supports/);
  });
});

describe('extractTownRows', () => {
  it('keeps general-election President and Senate rows, with every original column and in file order', () => {
    const text = csv([
      { town: 'HARTFORD', candidate: 'A', votes: '1' },
      { town: 'HARTFORD', candidate: 'B', votes: '2', office: 'US SENATE' },
      { town: 'HARTFORD', candidate: 'C', votes: '3', office: 'US HOUSE' },
      { town: 'HARTFORD', candidate: 'D', votes: '4', office: 'TOWN COUNCIL' },
    ]);
    const out = extractTownRows(text);
    expect(out.rows).toBe(2);
    const lines = out.csv.trim().split('\n');
    expect(lines[0]).toBe(COLS.join(','));
    expect(lines[1]).toContain(',A,');
    expect(lines[2]).toContain(',B,');
  });
});

describe('candidateName', () => {
  it('removes the Rhode Island party tag only when it repeats the party column', () => {
    expect(candidateName('RI', 'Jane Q. Public (DEM)', 'DEM')).toBe('Jane Q. Public');
    expect(candidateName('RI', 'John Doe (Ind)', 'Ind')).toBe('John Doe');
    expect(candidateName('RI', 'John Doe (Jr)', 'Ind')).toBe('John Doe (Jr)');
    expect(candidateName('RI', 'Write-in', '')).toBe('Write-in');
  });
  it('leaves other states alone: running mates are written in parentheses there', () => {
    expect(candidateName('AZ', 'Name One (REP) / Name Two (REP)', 'REP')).toBe('Name One (REP) / Name Two (REP)');
    expect(candidateName('GA', 'Someone (REP)', 'REP')).toBe('Someone (REP)');
  });
});
