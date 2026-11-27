import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { medslParty, OTHER_BUCKET_LINES } from './medsl-county.ts';
import { isNonCandidateLine, precinctValue, precinctVotes } from './medsl-precinct.ts';

/** `office` text of a town-file row for each race office. */
export const TOWN_OFFICE_TEXT: Record<string, string> = { president: 'US PRESIDENT', 'us-senate': 'US SENATE' };

/** Extra non-candidate lines in the town files. */
const EXTRA_NON_CANDIDATE = new Set(['TOTAL BALLOTS CAST']);

/**
 * MEDSL town-level (precinct) rows for one race, rolled up to the map's units.
 *
 * - The unit comes from the row's `jurisdiction_name` (a town, or `FEDERAL` in Rhode Island) through the crosswalk:
 *   Connecticut towns go to planning regions (ct_town_to_region.csv), Rhode Island towns go to counties and
 *   `FEDERAL` goes to `44999` (votes that belong to no county). An unmatched label is an error.
 * - The mode rule is applied per precinct (TOTAL if that precinct has it, else every mode), then precincts are summed.
 * - Lines of one candidate on several party lines (fusion) stay separate here and are summed by the normalizer.
 * - A suppressed or blank precinct value makes the cell null, never 0 or a partial sum.
 */
export function medslTownAdapter(csvText: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const officeText = TOWN_OFFICE_TEXT[m.office];
  if (officeText === undefined) throw new Error(`${m.race_id}: town rollup supports ${Object.keys(TOWN_OFFICE_TEXT).join(', ')}, not ${m.office}`);
  const src = parse(csvText, { columns: true, skip_empty_lines: true, relax_quotes: true }) as Record<string, string>[];
  type Cell = { unit_id: string; candidate: string; party: string; precincts: Map<string, { mode: string; votes: number | null }[]> };
  const cells = new Map<string, Cell>();
  let seen = 0;
  for (const r of src) {
    if (r.year !== m.year || r.state_po !== m.state_po || r.stage !== 'GEN') continue;
    if (r.office!.trim().toUpperCase() !== officeText || r.special!.trim().toUpperCase() === 'TRUE') continue;
    const candidate = r.candidate!.trim();
    if (isNonCandidateLine(candidate) || EXTRA_NON_CANDIDATE.has(candidate.toUpperCase())) continue;
    const unit_id = xw.resolve(m.source_id, m.state_po, r.jurisdiction_name!);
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
    lines.push({ mode: r.mode!, votes: precinctVotes(r.votes!, `${m.state_po} ${r.jurisdiction_name} ${r.precinct} ${candidate}`) });
    c.precincts.set(pk, lines);
  }
  if (seen === 0) throw new Error(`${m.race_id}: no rows for ${officeText} in ${m.source_file}`);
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
  return { rows, statewide: [], suppressed };
}
