import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow } from '../types.ts';
import { addToCell, cellsToRows, newCells, medslParty, medslUnit, NON_CANDIDATE_ROWS, OTHER_BUCKET_LINES, parseCount } from './medsl-county.ts';

/**
 * MEDSL 2024 U.S. Senate county file. `source_contest` is `regular` or `special`: Nebraska had both on
 * one ballot and the file marks them with the `special` column. Write-ins are the file's own flag.
 * Fusion lines (one candidate on several party lines) are summed later by the normalizer.
 */
export function medslSenateAdapter(csvText: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  if (m.source_contest !== 'regular' && m.source_contest !== 'special') {
    throw new Error(`${m.race_id}: source_contest must be "regular" or "special", got "${m.source_contest}"`);
  }
  const wantSpecial = m.source_contest === 'special' ? 'TRUE' : 'FALSE';
  const src = parse(csvText, { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const cells = newCells();
  const countyTotals = new Map<string, Set<number>>();
  for (const r of src) {
    if (r.year !== m.year || r.state_po !== m.state_po || r.special!.toUpperCase() !== wantSpecial) continue;
    if (r.office!.toUpperCase() !== 'US SENATE') throw new Error(`Unexpected office "${r.office}" in ${m.state_po}`);
    if (r.stage !== 'GEN') throw new Error(`Unexpected stage "${r.stage}" in ${m.state_po}`);
    const candidate = r.candidate!.trim();
    if (NON_CANDIDATE_ROWS.has(candidate.toUpperCase())) continue;
    const unit_id = medslUnit(xw, m.source_id, m.state_po, r.county_fips!, r.county_name!);
    if (unit_id === null) continue;
    const votes = parseCount(r.votes!, `${m.state_po} ${r.county_name} ${candidate}`);
    // Scatter and "none of these" are not ballot candidates (MASTER_PLAN §3.7); they go to other_votes like write-ins.
    const party = r.writein!.toUpperCase() === 'TRUE' || OTHER_BUCKET_LINES.has(candidate.toUpperCase()) ? 'WRITE-IN' : medslParty(r.party_simplified!, r.party_detailed!);
    const totals = countyTotals.get(unit_id) ?? new Set<number>();
    totals.add(parseCount(r.totalvotes!, `${m.state_po} ${r.county_name} totalvotes`));
    countyTotals.set(unit_id, totals);
    addToCell(cells, unit_id, candidate, party, r.mode!, votes);
  }
  const out = cellsToRows(m.race_id, cells, countyTotals);
  return { rows: out.rows, statewide: [], derived_zero: out.derived_zero };
}
