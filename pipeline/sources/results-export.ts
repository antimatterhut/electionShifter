/**
 * The results site used by Nebraska, New Mexico and South Dakota: a spreadsheet with one sheet per contest (a row
 * per county, a column per candidate) and a CSV of the contest's totals with each candidate's party.
 */
import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import type { Sheet } from '../lib/xls.ts';
import { readXlsx } from '../lib/xlsx.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

/** The totals CSV that goes with a "<name>-by-county.xlsx" spreadsheet. */
export function totalsFileFor(spreadsheet: string): string {
  const name = spreadsheet.replace(/-by-county\.xlsx$/, '-totals.csv');
  if (name === spreadsheet) throw new Error(`Unexpected spreadsheet name ${spreadsheet}`);
  return name;
}

export function totalsRows(csvText: string): Record<string, string>[] {
  // The site writes the precinct column as ="1/1" (a spreadsheet formula) and ends rows with an extra comma.
  return parse(csvText, { columns: true, skip_empty_lines: true, bom: true, relax_quotes: true, relax_column_count: true }) as Record<string, string>[];
}

export function resultsExportRows(tabs: Sheet[], totalsCsv: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const contest = totalsRows(totalsCsv).filter((r) => clean(r.RaceName) === m.source_contest);
  const ids = [...new Set(contest.map((r) => r.RaceID!))];
  if (ids.length !== 1) throw new Error(`${m.race_id}: ${ids.length} contests named "${m.source_contest}" in the totals file`);
  const parties = new Map(contest.map((r) => [clean(r.CandidateName), clean(r.PartyCode)]));
  if (parties.size !== contest.length) throw new Error(`${m.race_id}: a candidate is listed twice in the totals file`);
  const statewide = contest.map((r) => stateRow(m, clean(r.CandidateName), clean(r.PartyCode), count(r.CandidateVotes, `${m.source_contest} total ${r.CandidateName}`)));

  // Sheet names start with the contest id; New Mexico also writes one sheet per vote method, and only "Total..." counts.
  const wanted = new RegExp(`^(?:Total)?${ids[0]}(?!\\d)`);
  const hits = tabs.filter((s) => wanted.test(s.name));
  if (hits.length !== 1) throw new Error(`${m.race_id}: ${hits.length} sheet matches for contest ${ids[0]}`);
  const sheet = hits[0]!.rows;
  const h = sheet.findIndex((r) => clean(r?.[1]) === 'County');
  if (h < 0) throw new Error(`${m.race_id}: no "County" header row`);
  const names = sheet[h]!.slice(2).map(clean);
  if (names.length !== parties.size || names.some((n) => !parties.has(n))) {
    throw new Error(`${m.race_id}: candidates differ between the spreadsheet (${names.join(', ')}) and the totals file`);
  }

  const rows: Row[] = [];
  const seen = new Set<string>();
  let totals = false;
  for (const r of sheet.slice(h + 1)) {
    const label = clean(r?.[1]);
    if (label === '') continue;
    if (totals) throw new Error(`${m.race_id}: rows follow the TOTALS row`);
    if (label === 'TOTALS') {
      totals = true;
      continue;
    }
    const unit = xw.resolve(m.source_id, m.state_po, label);
    once(seen, unit, `${m.source_contest} ${label}`);
    names.forEach((n, i) => rows.push(row(m, unit, n, parties.get(n)!, count(r![i + 2], `${m.source_contest} ${label} ${n}`))));
  }
  if (!totals) throw new Error(`${m.race_id}: no TOTALS row, so the sheet may be cut short`);
  return { rows, statewide };
}

const cache = new WeakMap<Buffer, Sheet[]>();

export function resultsExportAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const book = read(m.source_file);
  let tabs = cache.get(book);
  if (tabs === undefined) {
    tabs = readXlsx(book);
    cache.set(book, tabs);
  }
  return resultsExportRows(tabs, read(totalsFileFor(m.source_file)).toString('utf8'), m, xw);
}
