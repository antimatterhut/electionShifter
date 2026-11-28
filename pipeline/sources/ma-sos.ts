/**
 * Massachusetts election database: a CSV per contest with one row per city or town and a "TOTALS" row, and county
 * pages that list the towns of each county. Towns are summed to counties. "All Others" are the write-ins; "Blanks"
 * are not votes. Every row's votes, others and blanks must add up to its "Total Votes Cast".
 */
import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, partyWords, row, stateRow, type ReadFile } from './state-common.ts';

/** Town names listed on one county's page. */
export function maTowns(html: string): string[] {
  return [...html.matchAll(/<tr id="locality-id-\d+"[\s\S]*?<a class="label"[^>]*>([^<]+)<\/a>/g)].map((x) => clean(x[1]));
}

/** `counties` maps each county name to its page's town names. */
export function maRows(csvText: string, counties: Map<string, string[]>, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const county = new Map<string, string>();
  for (const [name, towns] of counties) {
    if (towns.length === 0) throw new Error(`${m.race_id}: no towns on the ${name} County page`);
    for (const t of towns) {
      if (county.has(t)) throw new Error(`${m.race_id}: ${t} is listed in two counties`);
      county.set(t, name);
    }
  }
  // The party row under the header stops at the last candidate, so rows differ in length; data rows are checked below.
  const [header = [], partyRow = [], ...body] = parse(csvText, { skip_empty_lines: true, bom: true, relax_column_count: true }) as string[][];
  const tail = header.slice(-3).map(clean);
  if (clean(header[0]) !== 'City/Town' || tail.join('|') !== 'All Others|Blanks|Total Votes Cast') {
    throw new Error(`${m.race_id}: unexpected header ${header.join(', ')}`);
  }
  const first = 3;
  const others = header.length - 3;
  const names = header.slice(first, others).map(clean);

  const sums = new Map<string, number[]>();
  const seen = new Set<string>();
  const statewide: Row[] = [];
  for (const r of body) {
    const town = clean(r[0]);
    if (r.length !== header.length) throw new Error(`${m.race_id}: row "${town}" has ${r.length} cells, not ${header.length}`);
    const values = r.slice(first).map((v, i) => count(v, `${m.race_id} ${town} ${clean(header[first + i])}`));
    if (values.some((v) => v === null)) throw new Error(`${m.race_id}: blank vote cell for ${town}`);
    const v = values as number[];
    const cast = v.pop()!;
    if (v.reduce((s, x) => s + x, 0) !== cast) throw new Error(`${m.race_id}: ${town} votes, others and blanks do not add up to the total votes cast`);
    v.pop(); // blanks
    if (statewide.length > 0) throw new Error(`${m.race_id}: rows follow the TOTALS row`);
    if (town === 'TOTALS') {
      names.forEach((n, i) => statewide.push(stateRow(m, n, partyWords(String(partyRow[first + i] ?? '')), v[i]!)));
      statewide.push(stateRow(m, 'All Others', 'W', v.at(-1)!));
      continue;
    }
    once(seen, town, `${m.race_id} ${town}`);
    const c = county.get(town);
    if (c === undefined) throw new Error(`${m.race_id}: town "${town}" is on no county page`);
    const sum = sums.get(c) ?? v.map(() => 0);
    v.forEach((x, i) => (sum[i]! += x));
    sums.set(c, sum);
  }
  if (statewide.length === 0) throw new Error(`${m.race_id}: no TOTALS row`);
  const missing = [...county.keys()].filter((t) => !seen.has(t));
  if (missing.length > 0) throw new Error(`${m.race_id}: no row for ${missing.slice(0, 5).join(', ')}`);

  const rows: Row[] = [];
  for (const [c, sum] of sums) {
    const unit = xw.resolve(m.source_id, m.state_po, c);
    names.forEach((n, i) => rows.push(row(m, unit, n, partyWords(String(partyRow[first + i] ?? '')), sum[i]!)));
    rows.push(row(m, unit, 'All Others', 'W', sum.at(-1)!));
  }
  return { rows, statewide };
}

export function maAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  // One page per county, named for the county as the unit registry spells it.
  const names = xw.units.filter((u) => u.state_po === m.state_po && u.kind === 'county').map((u) => u.name);
  const counties = new Map(names.map((c) => [c, maTowns(read(`county-${c}.html`).toString('utf8'))]));
  return maRows(read(m.source_file).toString('utf8'), counties, m, xw);
}
