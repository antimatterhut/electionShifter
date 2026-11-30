import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';

/**
 * Rows that count votes but are not candidates (turnout totals, undervotes, overvotes, spoiled
 * ballots). Their votes are never added to a candidate or to other_votes, because totals exclude
 * blanks, undervotes and overvotes (MASTER_PLAN §3.7).
 */
export const NON_CANDIDATE_ROWS = new Set(['TOTAL VOTES CAST', 'UNDERVOTES', 'OVERVOTES', 'SPOILED', 'BLANK', 'BLANK VOTES', 'VOID', 'VOID BALLOTS']);

/**
 * Lines that are real votes but not a person: scatter and the "none of these" option. They go to
 * other_votes so they count in the total and never appear as a candidate in a picker.
 */
export const OTHER_BUCKET_LINES = new Set(['SCATTERING', 'NONE OF THESE CANDIDATES']);

/** Party string handed to the normalizer for a MEDSL line. MEDSL spells the major parties several ways. */
export function medslParty(simplified: string, detailed: string): string {
  const s = simplified.trim().toUpperCase();
  if (s === 'DEMOCRAT' || s === 'REPUBLICAN' || s === 'LIBERTARIAN') return s;
  return detailed.trim().toUpperCase();
}

export function parseCount(v: string, context: string): number {
  const s = v.trim();
  if (!/^\d+$/.test(s)) throw new Error(`Bad vote value "${v}" at ${context}`);
  return Number(s);
}

/** A blank cell is "not reported" (null), never 0. Anything else must be a non-negative integer. */
export function parseCountOrNull(v: string, context: string): number | null {
  return v.trim() === '' ? null : parseCount(v, context);
}

/**
 * MEDSL `mode` rule (MASTER_PLAN §3.7): use the TOTAL rows if any exist for that county and candidate,
 * otherwise sum every mode. Never filter on TOTAL alone, because many counties have no TOTAL rows at
 * all (blank mode, VOTE CENTER only) and would silently vanish. Several rows with the same mode are
 * several lines of one bucket (for example two "OTHER" candidates in one county) and are summed.
 * Blank lines carry no number. If every line used is blank the result is null (not reported), and a
 * blank TOTAL is never replaced by a partial sum of the modes.
 */
export function applyModeRule(rows: { mode: string; votes: number | null }[]): number | null {
  const totals = rows.filter((r) => r.mode.trim().toUpperCase() === 'TOTAL');
  const use = totals.length > 0 ? totals : rows;
  const nums = use.filter((r) => r.votes !== null);
  return nums.length === 0 ? null : nums.reduce((s, r) => s + r.votes!, 0);
}

/**
 * Unit for a MEDSL county row. A five-digit FIPS that is a unit wins. Otherwise the county name goes
 * through the alias table (never fuzzy matching), unless the label is documented as not county data.
 * Returns null for a documented exclusion.
 */
export function medslUnit(
  xw: Crosswalk,
  sourceId: string,
  statePo: string,
  fips: string,
  name: string,
): string | null {
  const f = /^\d+$/.test(fips.trim()) ? fips.trim().padStart(5, '0') : '';
  if (f !== '' && xw.unitIds.has(f)) return f;
  if (xw.isExcluded(sourceId, statePo, name)) return null;
  return xw.resolve(sourceId, statePo, name);
}

export interface Cell {
  unit_id: string;
  candidate: string;
  party: string;
  lines: { mode: string; votes: number | null }[];
}

export const newCells = (): Map<string, Cell> => new Map();

export function addToCell(
  cells: Map<string, Cell>,
  unit_id: string,
  candidate: string,
  party: string,
  mode: string,
  votes: number | null,
): void {
  const key = `${unit_id}|${candidate}|${party}`;
  let c = cells.get(key);
  if (c === undefined) {
    c = { unit_id, candidate, party, lines: [] };
    cells.set(key, c);
  }
  c.lines.push({ mode, votes });
}

/**
 * Sum the lines of each (unit, candidate, party) cell with the mode rule and emit adapter rows.
 * A candidate with no number in a county is a derived zero only when the other candidates already add
 * up to that county's own `totalvotes` (`countyTotals`). Otherwise the value stays null and the race
 * fails completeness; a blank is never silently turned into 0.
 */
export function cellsToRows(
  raceId: string,
  cells: Map<string, Cell>,
  countyTotals?: Map<string, Set<number>>,
): { rows: Row[]; derived_zero: string[] } {
  // A candidate who appears elsewhere in the state but has no line at all in a county gets an empty cell,
  // so it follows the same rule as a blank cell instead of silently becoming "not reported".
  const keys = new Map<string, { candidate: string; party: string }>();
  const unitsSeen = new Set<string>();
  for (const c of cells.values()) {
    keys.set(`${c.candidate}|${c.party}`, { candidate: c.candidate, party: c.party });
    unitsSeen.add(c.unit_id);
  }
  if (countyTotals !== undefined) {
    for (const u of unitsSeen) for (const k of keys.values()) addEmptyCell(cells, u, k.candidate, k.party);
  }
  const derived_zero: string[] = [];
  const reported = new Map<string, number>();
  for (const c of cells.values()) reported.set(c.unit_id, (reported.get(c.unit_id) ?? 0) + (applyModeRule(c.lines) ?? 0));
  const resolve = (c: Cell): number | null => {
    const v = applyModeRule(c.lines);
    if (v !== null || countyTotals === undefined) return v;
    const t = countyTotals.get(c.unit_id);
    if (t !== undefined && t.size === 1 && [...t][0] === reported.get(c.unit_id)) {
      derived_zero.push(`${c.unit_id}|${c.candidate}`);
      return 0;
    }
    return null;
  };
  const rows: Row[] = [];
  const order = [...cells.values()].sort((a, b) =>
    a.unit_id !== b.unit_id
      ? a.unit_id < b.unit_id ? -1 : 1
      : a.candidate !== b.candidate
        ? a.candidate < b.candidate ? -1 : 1
        : a.party < b.party ? -1 : a.party > b.party ? 1 : 0,
  );
  for (const c of order) rows.push({ race_id: raceId, unit_id: c.unit_id, candidate: c.candidate, party: c.party, votes: resolve(c) });
  return { rows, derived_zero };
}

function addEmptyCell(cells: Map<string, Cell>, unit_id: string, candidate: string, party: string): void {
  const key = `${unit_id}|${candidate}|${party}`;
  if (!cells.has(key)) cells.set(key, { unit_id, candidate, party, lines: [] });
}

let parsed: { text: string; rows: Record<string, string>[] } | null = null;

/** Parse the file once for all states (a build reads the same file for every state's race). */
export function medslCountyRows(tabText: string): Record<string, string>[] {
  if (parsed === null || parsed.text !== tabText) {
    parsed = { text: tabText, rows: parse(tabText, { columns: true, delimiter: '\t', skip_empty_lines: true, relax_quotes: true }) as Record<string, string>[] };
  }
  return parsed.rows;
}

/**
 * MEDSL county presidential returns (tab file, all years). Only the race's year and state are read.
 * The file's `OTHER` rows are a bucket of every other candidate in the county, so they go to other_votes
 * (as a write-in style party), not to a candidate. The file has no statewide row, so `statewide` is empty.
 */
export function medslCountyAdapter(tabText: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const src = medslCountyRows(tabText);
  const cells = newCells();
  const countyTotals = new Map<string, Set<number>>();
  for (const r of src) {
    if (r.year !== m.year || r.state_po !== m.state_po) continue;
    if (r.office !== 'US PRESIDENT') throw new Error(`Unexpected office "${r.office}" in ${m.state_po}`);
    const candidate = r.candidate!.trim();
    if (NON_CANDIDATE_ROWS.has(candidate.toUpperCase())) continue;
    const unit_id = medslUnit(xw, m.source_id, m.state_po, r.county_fips!, r.county_name!);
    if (unit_id === null) continue;
    const ctx = `${m.state_po} ${r.county_name} ${candidate}`;
    const votes = parseCountOrNull(r.candidatevotes!, ctx);
    const totals = countyTotals.get(unit_id) ?? new Set<number>();
    totals.add(parseCount(r.totalvotes!, ctx));
    countyTotals.set(unit_id, totals);
    const bucket = candidate.toUpperCase() === 'OTHER' && r.party!.trim().toUpperCase() === 'OTHER';
    addToCell(cells, unit_id, candidate, bucket ? 'WRITE-IN' : medslParty(r.party!, r.party!), r.mode!, votes);
  }
  const out = cellsToRows(m.race_id, cells, countyTotals);
  return { rows: out.rows, statewide: [], derived_zero: out.derived_zero };
}
