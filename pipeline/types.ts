export type Group = 'D' | 'R' | 'L' | 'G' | 'I' | 'O';

/** One adapter output row. votes is null when the source suppressed or did not report the value. */
export interface Row {
  race_id: string;
  unit_id: string;
  candidate: string;
  party: string;
  votes: number | null;
}

export interface Candidate {
  candidate_id: string;
  name: string;
  party: string;
  group: Group;
  /** Owner-approved side for margin views (alignment.csv); `O` is neither side. */
  aligned: 'D' | 'R' | 'O' | null;
}

export interface RaceFile {
  schema_version: 1;
  race_id: string;
  units: string[];
  candidates: Candidate[];
  votes: (number | null)[][];
  other_votes: (number | null)[];
  total_votes: (number | null)[];
}

export interface RaceMapRow {
  source_id: string;
  source_file: string;
  source_contest: string;
  race_id: string;
  year: string;
  election_date: string;
  state_po: string;
  office: string;
  office_label: string;
  seat: string;
  stage: string;
  status: string;
  as_of: string;
  source_label: string;
  method_note: string;
  /** Where the certification is recorded and its date. Filled only for certified races (docs/REFRESH.md). */
  certified_source?: string;
  certified_date?: string;
}

/** What an adapter returns: county-level rows, plus the source's own statewide rows if it has any. */
export interface AdapterResult {
  rows: Row[];
  statewide: Row[];
  /** "unit_id|candidate" cells with no number in the source that were set to 0 because the county's other candidates already add up to its own total. Reported, not hidden. */
  derived_zero?: string[];
  /** "unit_id|candidate" cells left null because the source suppressed (`*`) or left blank at least one precinct in the county. */
  suppressed?: string[];
  /** Labels of source rows left out because they are documented as not county data (overrides/excluded_rows.csv). Their votes belong to some county, so a race with any of them is incomplete. */
  excluded?: string[];
}

export interface ReferenceRow {
  race_id: string;
  candidate_match: string;
  votes: string;
  total_votes: string;
  status: string;
  source_url: string;
  retrieved: string;
  note: string;
}

export const STATEWIDE_UNIT = 'STATE';
