import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

interface CaEntry {
  raceTitle: string;
  Reporting: string;
  candidates: { Name: string; Party: string; Votes: string }[];
}

/**
 * California Secretary of State results API, one file per contest: an array holding the statewide result and one
 * result per county, each titled "<contest> - <County> County Results" or "<contest> - Statewide Results".
 */
export function caRows(json: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const entries = JSON.parse(json) as CaEntry[];
  const rows: Row[] = [];
  const statewide: Row[] = [];
  const seen = new Set<string>();
  const prefix = `${m.source_contest} - `;
  for (const e of entries) {
    const title = clean(e.raceTitle);
    if (!title.startsWith(prefix)) throw new Error(`${m.race_id}: unexpected result "${title}"`);
    const where = title.slice(prefix.length);
    const county = /^(.+?)(?: County)? Results$/.exec(where)?.[1];
    if (county === undefined) throw new Error(`${m.race_id}: unexpected result "${title}"`);
    const unit = county === 'Statewide' ? null : xw.resolve(m.source_id, m.state_po, county);
    for (const c of e.candidates) {
      const name = clean(c.Name);
      once(seen, `${unit}|${name}`, `${title} ${name}`);
      const votes = count(c.Votes, `${title} ${name}`);
      if (unit === null) statewide.push(stateRow(m, name, clean(c.Party), votes));
      else rows.push(row(m, unit, name, clean(c.Party), votes));
    }
  }
  if (statewide.length === 0) throw new Error(`${m.race_id}: no statewide result`);
  return { rows, statewide };
}

export function caAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return caRows(read(m.source_file).toString('utf8'), m, xw);
}
