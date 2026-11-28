/**
 * Montana and Oregon run the same results site as Nebraska (results-export.ts) but export differently.
 *
 * Montana: one sheet per contest, headed "<contest>", "County", then "NAME\nParty" per candidate. No totals file
 * is offered, so the sheet's own TOTALS row is the statewide row.
 *
 * Oregon: one sheet per contest, headed "<contest>", "County", "CountyID", then a name per candidate, and a CSV of
 * the same contests with each candidate's party and statewide votes, which is the statewide row.
 */
import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import type { Sheet } from '../lib/xls.ts';
import { readXlsx } from '../lib/xlsx.ts';
import type { AdapterResult, RaceMapRow } from '../types.ts';
import { gridRows, type GridColumn } from './county-grid.ts';
import { clean, count, partyWords, stateRow, type ReadFile } from './state-common.ts';

/** The one sheet whose header row starts with this contest title, and that header row's index. */
function contestSheet(tabs: Sheet[], m: RaceMapRow): { sheet: Sheet['rows']; h: number } {
  const hits = tabs.flatMap((s) => {
    const h = s.rows.findIndex((r) => clean(r?.[0]) === m.source_contest && clean(r?.[1]) === 'County');
    return h < 0 ? [] : [{ sheet: s.rows, h }];
  });
  if (hits.length !== 1) throw new Error(`${m.race_id}: ${hits.length} tabs for contest "${m.source_contest}"`);
  return hits[0]!;
}

export function mtRows(tabs: Sheet[], m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const { sheet, h } = contestSheet(tabs, m);
  const columns: GridColumn[] = sheet[h]!.slice(2).map((cell, i) => {
    const lines = String(cell ?? '').split(/\r?\n/).map(clean).filter((s) => s !== '');
    if (lines.length !== 2) throw new Error(`${m.race_id}: candidate column "${clean(cell)}" is not a name and a party`);
    return { index: i + 2, name: lines[0]!, party: partyWords(lines[1]!) };
  });
  return gridRows({ sheet, from: h + 1, label: 1, columns, total: 'TOTALS' }, m, xw);
}

/** "Democrat, Working Families" lists every nominating party; the shared rule takes the first one it knows. */
function nominations(parties: string): string {
  return parties.split(',').map((p) => partyWords(p)).join('/');
}

export function orRows(tabs: Sheet[], totalsCsv: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  // The export ends rows with an extra comma.
  const all = parse(totalsCsv, { columns: true, skip_empty_lines: true, bom: true, relax_column_count: true }) as Record<string, string>[];
  const contest = all.filter((r) => clean(r.ContestName) === m.source_contest);
  if (new Set(contest.map((r) => r.ContestID)).size !== 1) throw new Error(`${m.race_id}: no single contest "${m.source_contest}" in the totals file`);
  const parties = new Map(contest.map((r) => [clean(r.CandidateName), nominations(r.NominatingParty!)]));
  if (parties.size !== contest.length) throw new Error(`${m.race_id}: a candidate is listed twice in the totals file`);

  const { sheet, h } = contestSheet(tabs, m);
  if (clean(sheet[h]![2]) !== 'CountyID') throw new Error(`${m.race_id}: no CountyID column`);
  const columns: GridColumn[] = sheet[h]!.slice(3).map((cell, i) => {
    const name = clean(cell);
    const party = parties.get(name);
    if (party === undefined) throw new Error(`${m.race_id}: "${name}" is in the spreadsheet but not in the totals file`);
    return { index: i + 3, name, party };
  });
  if (columns.length !== parties.size) throw new Error(`${m.race_id}: candidates differ between the spreadsheet and the totals file`);
  const { rows } = gridRows({ sheet, from: h + 1, label: 1, columns, total: 'TOTALS' }, m, xw);
  const statewide = contest.map((r) =>
    stateRow(m, clean(r.CandidateName), parties.get(clean(r.CandidateName))!, count(r.CandidateVotes, `${m.race_id} total ${r.CandidateName}`)),
  );
  return { rows, statewide };
}

export function mtAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return mtRows(readXlsx(read(m.source_file)), m, xw);
}

export function orAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const csv = m.source_file.replace(/\.xlsx$/, '.csv');
  if (csv === m.source_file) throw new Error(`Unexpected spreadsheet name ${m.source_file}`);
  return orRows(readXlsx(read(m.source_file)), read(csv).toString('utf8'), m, xw);
}
