/**
 * Wyoming Secretary of State: the "Statewide Candidates" sheet puts every statewide contest side by side. A row
 * names the contests, the row under it names each contest's candidates ("Name (R)") followed by write-ins,
 * overvotes and undervotes, then one row per county and a "Total" row.
 */
import type { Crosswalk } from '../crosswalk.ts';
import { readXlsx } from '../lib/xlsx.ts';
import { readZip } from '../lib/zip.ts';
import type { AdapterResult, RaceMapRow } from '../types.ts';
import { gridRows, onlyRow, type Grid, type GridColumn } from './county-grid.ts';
import { clean, type ReadFile } from './state-common.ts';

const MEMBER = /^2026 General Results Summaries - OFFICIAL\.xlsx$/;
const SHEET = 'Statewide Candidates';
const NOT_VOTES = new Set(['Overvotes', 'Undervotes']);

export function wyRows(sheet: Grid['sheet'], m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const h = onlyRow(sheet, (r) => r.some((c) => clean(c) === m.source_contest), `${m.race_id} "${m.source_contest}"`);
  const contests = sheet[h]!;
  const start = contests.findIndex((c) => clean(c) === m.source_contest);
  // The contest's columns run to the next contest title.
  let end = start + 1;
  const names = sheet[h + 1] ?? [];
  while (end < names.length && clean(contests[end]) === '') end++;
  const columns: GridColumn[] = [];
  for (let i = start; i < end; i++) {
    const text = clean(names[i]);
    if (text === '' || NOT_VOTES.has(text)) continue;
    const hit = /^(.*\S) \(([A-Z])\)$/.exec(text);
    if (hit === null && text !== 'Write-Ins') throw new Error(`${m.race_id}: candidate column "${text}" has no party`);
    columns.push({ index: i, name: hit?.[1] ?? text, party: hit?.[2] ?? '' });
  }
  return gridRows({ sheet, from: h + 2, label: 0, columns, total: 'Total' }, m, xw);
}

const cache = new WeakMap<Buffer, Grid['sheet']>();

export function wyAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const zip = read(m.source_file);
  let sheet = cache.get(zip);
  if (sheet === undefined) {
    const entry = readZip(zip).filter((e) => MEMBER.test(e.name));
    if (entry.length !== 1) throw new Error(`Wyoming zip: ${entry.length} summary spreadsheets`);
    const tab = readXlsx(entry[0]!.data).find((s) => s.name === SHEET);
    if (tab === undefined) throw new Error(`Wyoming summary has no "${SHEET}" sheet`);
    sheet = tab.rows;
    cache.set(zip, sheet);
  }
  return wyRows(sheet, m, xw);
}
