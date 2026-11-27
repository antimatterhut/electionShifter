import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { medslParty, medslUnit, NON_CANDIDATE_ROWS, OTHER_BUCKET_LINES, parseCount } from './medsl-county.ts';

export interface OfficeSpec {
  /** Race-id slug, shared with the 2026 races so the same office can be compared across years. */
  office: string;
  label: string;
}

/**
 * Statewide executive and regulatory offices (Phase 13 scope). The key is MEDSL's `office` text; the
 * value is the office slug used in race ids. Judges, retention questions, ballot measures, boards of
 * education and regents are not in this list, so they are never extracted.
 */
export const STATEWIDE_OFFICES: Record<string, OfficeSpec> = {
  GOVERNOR: { office: 'governor', label: 'Governor' },
  'GOVERNOR AND LIEUTENANT GOVERNOR': { office: 'governor', label: 'Governor' },
  'LIEUTENANT GOVERNOR': { office: 'lt-governor', label: 'Lieutenant Governor' },
  'ATTORNEY GENERAL': { office: 'attorney-general', label: 'Attorney General' },
  'SECRETARY OF STATE': { office: 'secretary-of-state', label: 'Secretary of State' },
  TREASURER: { office: 'treasurer', label: 'Treasurer' },
  'STATE TREASURER': { office: 'treasurer', label: 'Treasurer' },
  AUDITOR: { office: 'auditor', label: 'Auditor' },
  'STATE AUDITOR': { office: 'auditor', label: 'Auditor' },
  'AUDITOR GENERAL': { office: 'auditor', label: 'Auditor General' },
  COMPTROLLER: { office: 'comptroller', label: 'Comptroller' },
  'SUPERINTENDENT OF PUBLIC INSTRUCTION': { office: 'superintendent', label: 'Superintendent of Public Instruction' },
  'COMMISSIONER OF AGRICULTURE': { office: 'agriculture-commissioner', label: 'Agriculture Commissioner' },
  'COMMISSIONER OF INSURANCE': { office: 'insurance-commissioner', label: 'Insurance Commissioner' },
  'INSURANCE COMMISSIONER': { office: 'insurance-commissioner', label: 'Insurance Commissioner' },
  'COMMISSIONER OF LABOR': { office: 'labor-commissioner', label: 'Labor Commissioner' },
  'COMMISSIONER OF PUBLIC LANDS': { office: 'land-commissioner', label: 'Commissioner of Public Lands' },
  'PUBLIC SERVICE COMMISSIONER': { office: 'public-service-commission', label: 'Public Service Commissioner' },
  'PRESIDENT, PUBLIC SERVICE COMMISSION': { office: 'public-service-commission', label: 'Public Service Commission President' },
  'PUBLIC UTILITIES COMMISSIONER': { office: 'public-service-commission', label: 'Public Utilities Commissioner' },
  'CORPORATION COMMISSIONER': { office: 'corporation-commissioner', label: 'Corporation Commissioner' },
};

/**
 * A statewide row has district `STATEWIDE` (any dataverse: MEDSL tags Oklahoma's Corporation Commissioner
 * LOCAL but gives it district STATEWIDE), or no district with dataverse STATE (ND, SD, WV). A blank district
 * with another dataverse is a county or city office with the same title (county auditor, treasurer, comptroller).
 */
export function isStatewideRow(district: string, dataverse: string): boolean {
  const d = district.trim().toUpperCase();
  return d === 'STATEWIDE' || (d === '' && dataverse.trim().toUpperCase() === 'STATE');
}

/** The spec for a precinct-file row, or null when the row is not a statewide office in scope. */
export function classifyOffice(office: string, district: string, special: string, dataverse: string): OfficeSpec | null {
  if (!isStatewideRow(district, dataverse) || special.trim().toUpperCase() === 'TRUE') return null;
  return STATEWIDE_OFFICES[office.trim().toUpperCase()] ?? null;
}

/**
 * Offices MEDSL labels STATEWIDE although they are county offices: New Hampshire's county treasurers (a
 * different candidate in each county; the state treasurer is chosen by the legislature). Key: STATE|OFFICE.
 */
export const NOT_STATEWIDE = new Set(['NH|TREASURER']);

/** Texas comes from the Texas Legislative Council (Phase 4/7), so its precinct file is not fetched. */
/**
 * Lines in the precinct files that count ballots but are not candidates: the shared list (undervotes,
 * overvotes, totals) plus `BLANKS` (VT), `INVALID` / `INVALID VOTES` (UT, IN), `UNDER VOTES` / `OVER VOTES` (AL), `CAST VOTES` (OR ballots cast) and
 * `*NOT QUALIFIED n*` (AZ names of people who did not qualify; their votes count for no one). Never added to a
 * candidate or to other_votes, because totals exclude blanks, undervotes and overvotes (MASTER_PLAN §3.7).
 */
export function isNonCandidateLine(candidate: string): boolean {
  const c = candidate.trim().toUpperCase();
  return NON_CANDIDATE_ROWS.has(c) || ['BLANKS', 'INVALID', 'INVALID VOTES', 'CAST VOTES', 'UNDER VOTES', 'OVER VOTES'].includes(c) || /^\*NOT QUALIFIED \d+\*$/.test(c);
}

export const PRECINCT_SKIP_STATES = new Set(['TX']);

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Keep the rows of one MEDSL precinct file that are in-scope statewide offices, general election only.
 * Output is the file's own columns, in file order, so the raw snapshot is a plain row subset.
 * An office that appears in only one county is dropped: MEDSL labels Baltimore City's comptroller (a city
 * office) with district STATEWIDE, and a real statewide office is on every county's ballot.
 */
export function extractStatewideRows(csvText: string): { csv: string; rows: number; offices: string[] } {
  const src = parse(csvText, { columns: true, skip_empty_lines: true, relax_quotes: true, bom: true }) as Record<string, string>[];
  if (src.length === 0) throw new Error('Empty precinct file');
  const cols = Object.keys(src[0]!);
  const picked = src.filter((r) => r.stage === 'GEN' && classifyOffice(r.office!, r.district!, r.special!, r.dataverse!) !== null && !NOT_STATEWIDE.has(`${r.state_po}|${r.office!.trim().toUpperCase()}`));
  const counties = new Map<string, Set<string>>();
  for (const r of picked) {
    const k = r.office!.trim().toUpperCase();
    const s = counties.get(k) ?? new Set<string>();
    s.add(r.county_fips || r.county_name!);
    counties.set(k, s);
  }
  const keep = picked.filter((r) => counties.get(r.office!.trim().toUpperCase())!.size > 1);
  const lines = [cols.join(','), ...keep.map((r) => cols.map((c) => csvCell(r[c] ?? '')).join(','))];
  const offices = [...new Set(keep.map((r) => r.office!.trim().toUpperCase()))].sort();
  return { csv: lines.join('\n') + '\n', rows: keep.length, offices };
}

/**
 * A vote cell: `*` (suppressed) or blank is null, never 0; anything else must be a non-negative integer.
 * Arizona writes whole numbers as `3.0`; that is accepted as 3, while `3.5` is still an error.
 */
export function precinctVotes(v: string, context: string): number | null {
  const s = v.trim();
  if (s === '*' || s === '') return null;
  return parseCount(s.replace(/^(\d+)\.0+$/, '$1'), context);
}

/**
 * One precinct and candidate: the TOTAL rows if the precinct has any, else every mode. A suppressed or blank
 * line among the lines used makes the whole value null (a sum without it would be a wrong number).
 */
export function precinctValue(lines: { mode: string; votes: number | null }[]): number | null {
  const totals = lines.filter((l) => l.mode.trim().toUpperCase() === 'TOTAL');
  const use = totals.length > 0 ? totals : lines;
  let sum = 0;
  for (const l of use) {
    if (l.votes === null) return null;
    sum += l.votes;
  }
  return sum;
}

/**
 * Precinct rows to county rows for one statewide race.
 * - The mode rule is applied inside each precinct (TOTAL if that precinct has it, else every mode), then
 *   precincts are summed. Applying it to a whole county would drop precincts that have no TOTAL row.
 * - A candidate whose county sum includes any suppressed (`*`) precinct is null for that county: a partial
 *   sum is not a county total. Those cells are listed in `suppressed`.
 * - Write-ins, scatter and "none of these" go to other_votes; undervotes, overvotes and totals are dropped.
 */
const byUnitCandidate = (a: Row, b: Row): number =>
  a.unit_id !== b.unit_id ? (a.unit_id < b.unit_id ? -1 : 1) : a.candidate !== b.candidate ? (a.candidate < b.candidate ? -1 : 1) : a.party < b.party ? -1 : a.party > b.party ? 1 : 0;

/** A candidate counts as "common" when listed in at least this share of the counties that report the race. */
export const COMMON_SHARE = 0.9;

/**
 * Owner decision (Phase 13): a named candidate with no rows at all in a county is read as 0 when the county's
 * other candidates have rows. Guards, so a name-spelling problem is never turned into zeros: the candidate must be
 * common (listed in at least 90% of counties) and not a Democratic or Republican nominee, and the county must contain only common candidates (no variant
 * spelling, no one-county name). Everything else stays null and the race is a gap. Reported as derived zeros.
 */
export function deriveZeros(raceId: string, rows: Row[]): { rows: Row[]; cells: string[] } {
  const units = new Set(rows.map((r) => r.unit_id));
  const cand = new Map<string, { candidate: string; party: string; units: Set<string> }>();
  const byUnit = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.party === 'WRITE-IN') continue;
    const k = `${r.candidate}|${r.party}`;
    const e = cand.get(k) ?? { candidate: r.candidate, party: r.party, units: new Set<string>() };
    e.units.add(r.unit_id);
    cand.set(k, e);
    byUnit.set(r.unit_id, (byUnit.get(r.unit_id) ?? new Set()).add(k));
  }
  // A Democratic or Republican nominee always gets votes, so a missing county is missing data, never a zero.
  const major = (p: string) => p === 'DEMOCRAT' || p === 'REPUBLICAN';
  const common = [...cand.entries()].filter(([, e]) => e.units.size >= COMMON_SHARE * units.size && !major(e.party));
  const commonKeys = new Set([...cand.entries()].filter(([, e]) => e.units.size >= COMMON_SHARE * units.size).map(([k]) => k));
  const out: Row[] = [];
  const cells: string[] = [];
  for (const u of [...units].sort()) {
    const here = byUnit.get(u) ?? new Set<string>();
    if (![...here].every((k) => commonKeys.has(k))) continue;
    for (const [k, e] of common) {
      if (here.has(k)) continue;
      out.push({ race_id: raceId, unit_id: u, candidate: e.candidate, party: e.party, votes: 0 });
      cells.push(`${u}|${e.candidate}`);
    }
  }
  return { rows: out, cells };
}

let parsed: { text: string; rows: Record<string, string>[] } | null = null;

/** Parse a state file once for all of its offices (a build reads the same file for every race of the state). */
function parsedRows(csvText: string): Record<string, string>[] {
  if (parsed === null || parsed.text !== csvText) {
    parsed = { text: csvText, rows: parse(csvText, { columns: true, skip_empty_lines: true, relax_quotes: true }) as Record<string, string>[] };
  }
  return parsed.rows;
}

export function medslPrecinctAdapter(csvText: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const src = parsedRows(csvText);
  type Cell = { unit_id: string; candidate: string; party: string; precincts: Map<string, { mode: string; votes: number | null }[]> };
  const cells = new Map<string, Cell>();
  let seen = 0;
  const excluded = new Set<string>();
  for (const r of src) {
    if (r.year !== m.year || r.state_po !== m.state_po || r.stage !== 'GEN') continue;
    if (r.office!.trim().toUpperCase() !== m.source_contest.toUpperCase() || !isStatewideRow(r.district!, r.dataverse!)) continue;
    if (r.special!.trim().toUpperCase() === 'TRUE') continue;
    const candidate = r.candidate!.trim();
    if (isNonCandidateLine(candidate)) continue;
    const unit_id = medslUnit(xw, m.source_id, m.state_po, r.county_fips!, r.county_name!);
    if (unit_id === null) {
      excluded.add(r.county_name!.trim());
      continue;
    }
    seen++;
    const writeIn = r.writein!.toUpperCase() === 'TRUE' || OTHER_BUCKET_LINES.has(candidate.toUpperCase());
    const party = writeIn ? 'WRITE-IN' : medslParty(r.party_simplified!, r.party_detailed!);
    const key = `${unit_id}|${candidate}|${party}`;
    let c = cells.get(key);
    if (c === undefined) {
      c = { unit_id, candidate, party, precincts: new Map() };
      cells.set(key, c);
    }
    const pk = `${r.jurisdiction_fips ?? ''}|${r.precinct ?? ''}`;
    const lines = c.precincts.get(pk) ?? [];
    lines.push({ mode: r.mode!, votes: precinctVotes(r.votes!, `${m.state_po} ${r.county_name} ${r.precinct} ${candidate}`) });
    c.precincts.set(pk, lines);
  }
  if (seen === 0) throw new Error(`${m.race_id}: no rows for "${m.source_contest}" in ${m.source_file}`);
  const suppressed: string[] = [];
  const rows: Row[] = [];
  const order = [...cells.values()].sort((a, b) =>
    a.unit_id !== b.unit_id ? (a.unit_id < b.unit_id ? -1 : 1) : a.candidate !== b.candidate ? (a.candidate < b.candidate ? -1 : 1) : a.party < b.party ? -1 : a.party > b.party ? 1 : 0,
  );
  for (const c of order) {
    let sum: number | null = 0;
    for (const lines of c.precincts.values()) {
      const v = precinctValue(lines);
      sum = v === null || sum === null ? null : sum + v;
    }
    if (sum === null) suppressed.push(`${c.unit_id}|${c.candidate}`);
    rows.push({ race_id: m.race_id, unit_id: c.unit_id, candidate: c.candidate, party: c.party, votes: sum });
  }
  const derived_zero = deriveZeros(m.race_id, rows);
  return { rows: [...rows, ...derived_zero.rows].sort(byUnitCandidate), statewide: [], suppressed, excluded: [...excluded].sort(), derived_zero: derived_zero.cells };
}
