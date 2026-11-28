/**
 * A spreadsheet laid out as a grid: one row per county, one column per candidate, and a totals row at the end.
 * Montana, New Hampshire, Oregon and Wyoming publish this shape; each adapter finds the columns, this reads them.
 */
import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow } from './state-common.ts';

export interface GridColumn {
  index: number;
  name: string;
  party: string;
}

export interface Grid {
  sheet: ((unknown[]) | undefined)[];
  /** First row that may hold a county. */
  from: number;
  /** Column that names the county. */
  label: number;
  columns: GridColumn[];
  /** Label of the totals row, which must exist and must come last. */
  total: string;
}

export function gridRows(grid: Grid, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  if (grid.columns.length === 0) throw new Error(`${m.race_id}: no candidate columns`);
  const rows: Row[] = [];
  let statewide: Row[] | undefined;
  const seen = new Set<string>();
  for (const r of grid.sheet.slice(grid.from)) {
    const label = clean(r?.[grid.label]);
    if (label === '') continue;
    if (statewide !== undefined) throw new Error(`${m.race_id}: rows follow the ${grid.total} row`);
    if (label === grid.total) {
      statewide = grid.columns.map((c) => stateRow(m, c.name, c.party, count(r![c.index], `${m.race_id} ${grid.total} ${c.name}`)));
      continue;
    }
    const unit = xw.resolve(m.source_id, m.state_po, label);
    once(seen, unit, `${m.race_id} ${label}`);
    for (const c of grid.columns) rows.push(row(m, unit, c.name, c.party, count(r![c.index], `${m.race_id} ${label} ${c.name}`)));
  }
  if (statewide === undefined) throw new Error(`${m.race_id}: no ${grid.total} row, so the sheet may be cut short`);
  return { rows, statewide };
}

/** Index of the single sheet row that satisfies `test`. */
export function onlyRow(sheet: Grid['sheet'], test: (r: unknown[]) => boolean, what: string): number {
  const hits = sheet.flatMap((r, i) => (r !== undefined && test(r) ? [i] : []));
  if (hits.length !== 1) throw new Error(`${what}: ${hits.length} header rows found`);
  return hits[0]!;
}
