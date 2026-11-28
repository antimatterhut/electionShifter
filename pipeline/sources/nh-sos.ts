/**
 * New Hampshire Secretary of State county summary: one spreadsheet per office, headed "Summary By Counties" with a
 * column per candidate ("Name, d") and a write-in column, then the ten counties and a "TOTALS" row.
 */
import type { Crosswalk } from '../crosswalk.ts';
import { readXlsx } from '../lib/xlsx.ts';
import type { AdapterResult, RaceMapRow } from '../types.ts';
import { gridRows, onlyRow, type Grid, type GridColumn } from './county-grid.ts';
import { clean, type ReadFile } from './state-common.ts';

export function nhRows(sheet: Grid['sheet'], m: RaceMapRow, xw: Crosswalk): AdapterResult {
  if (!sheet.some((r) => clean(r?.[1]) === m.source_contest)) throw new Error(`${m.race_id}: the spreadsheet is not headed "${m.source_contest}"`);
  const h = onlyRow(sheet, (r) => clean(r[0]) === 'Summary By Counties', m.race_id);
  const columns: GridColumn[] = [];
  sheet[h]!.forEach((cell, index) => {
    const text = clean(cell);
    if (index === 0 || text === '') return;
    const hit = /^(.*\S), ([a-z]+)$/.exec(text);
    if (hit === null && text !== 'Write-Ins') throw new Error(`${m.race_id}: candidate column "${text}" has no party`);
    columns.push({ index, name: hit?.[1] ?? text, party: hit?.[2] ?? '' });
  });
  return gridRows({ sheet, from: h + 1, label: 0, columns, total: 'TOTALS' }, m, xw);
}

export function nhAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const tabs = readXlsx(read(m.source_file));
  if (tabs.length !== 1) throw new Error(`${m.source_file}: expected one sheet, found ${tabs.length}`);
  return nhRows(tabs[0]!.rows, m, xw);
}
