import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import { STATEWIDE_UNIT, type AdapterResult, type RaceMapRow, type Row } from '../types.ts';

/** Strict integer parse. Empty or "*" means suppressed (null); anything else non-numeric throws. */
export function parseVotes(v: string, context: string): number | null {
  const s = v.trim();
  if (s === '' || s === '*') return null;
  if (!/^\d+$/.test(s)) throw new Error(`Bad vote value "${v}" at ${context}`);
  return Number(s);
}

/**
 * Only Rhode Island's feed writes the party after the name (`Name (DEM)`, `Name (Ind)`). The tag repeats the party column, so it is
 * removed when it equals that column; any other parenthesis is part of the name and stays.
 */
export function candidateName(statePo: string, candidate: string, party: string): string {
  if (statePo !== 'RI') return candidate; // other states' feeds use parentheses for running mates and keep them in the name
  const m = /^(.*\S)\s+\(([^()]*)\)$/.exec(candidate.trim());
  return m !== null && m[2]!.trim().toUpperCase() === party.trim().toUpperCase() ? m[1]! : candidate;
}

let parsed: { text: string; rows: Record<string, string>[] } | null = null;

/** Parse a state file once for all of its contests (a build reads the same file for every race of the state). */
function parsedRows(csvText: string): Record<string, string>[] {
  if (parsed === null || parsed.text !== csvText) {
    parsed = { text: csvText, rows: parse(csvText, { columns: true, skip_empty_lines: true }) as Record<string, string>[] };
  }
  return parsed.rows;
}

/** Pushbuild feed rows for the contests listed in race_map. State rows become `statewide`. */
export function pushbuildAdapter(csvText: string, map: RaceMapRow[], xw: Crosswalk): AdapterResult {
  const src = parsedRows(csvText);
  const byContest = new Map(map.map((m) => [m.source_contest, m]));
  const rows: Row[] = [];
  const statewide: Row[] = [];
  for (const r of src) {
    const m = byContest.get(r.contest!);
    if (m === undefined || r.state !== m.state_po) continue;
    const ctx = `${r.state} ${r.contest} ${r.county} ${r.candidate}`;
    const votes = parseVotes(r.votes!, ctx);
    if (r.level === 'state') {
      statewide.push({ race_id: m.race_id, unit_id: STATEWIDE_UNIT, candidate: candidateName(m.state_po, r.candidate!, r.party!), party: r.party!, votes });
    } else if (r.level === 'county') {
      // The feed has some county rows with no county label (statewide subtotals); they are not units.
      if (r.county!.trim() === '') continue;
      if (xw.isExcluded(m.source_id, m.state_po, r.county!)) continue;
      const unit_id = xw.resolve(m.source_id, m.state_po, r.county!);
      rows.push({ race_id: m.race_id, unit_id, candidate: candidateName(m.state_po, r.candidate!, r.party!), party: r.party!, votes });
    } else {
      throw new Error(`Unexpected level "${r.level}" at ${ctx}`);
    }
  }
  return { rows, statewide };
}
