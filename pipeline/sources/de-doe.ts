import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, partyWords, row, stateRow, type ReadFile } from './state-common.ts';

/**
 * Delaware Department of Elections "results by county with Wilmington" JSON. One object per contest and candidate,
 * with a column per county (headed by the county's name in the unit registry) and a statewide column. Wilmington
 * and "Rest of New Castle" are parts of New Castle County, so they are checked against it and not added.
 */
export function deRows(json: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const entries = JSON.parse(json.replace(/^﻿/, '')) as Record<string, unknown>[];
  const rows: Row[] = [];
  const statewide: Row[] = [];
  const seen = new Set<string>();
  const counties = xw.units.filter((u) => u.state_po === m.state_po);
  for (const e of entries) {
    if (clean(e['Contest Title']) !== m.source_contest) continue;
    const name = clean(e['Candidate Name']);
    const party = partyWords(String(e['Party Name'] ?? ''));
    const ctx = `${m.source_contest} ${name}`;
    once(seen, name, ctx);
    const parts = [e['Wilmington'], e['Rest of New Castle'], e['New Castle']].map((v) => count(v, ctx));
    if (parts.some((v) => v === null) || parts[0]! + parts[1]! !== parts[2]) throw new Error(`Wilmington and the rest of New Castle do not add up at ${ctx}`);
    for (const c of counties) {
      if (!(c.name in e)) throw new Error(`No ${c.name} column at ${ctx}`);
      rows.push(row(m, c.unit_id, name, party, count(e[c.name], `${ctx} ${c.name}`)));
    }
    statewide.push(stateRow(m, name, party, count(e['State'], `${ctx} State`)));
  }
  if (rows.length === 0) throw new Error(`${m.race_id}: no rows for contest "${m.source_contest}"`);
  return { rows, statewide };
}

export function deAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return deRows(read(m.source_file).toString('utf8'), m, xw);
}
