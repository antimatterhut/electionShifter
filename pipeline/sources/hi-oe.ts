/**
 * Hawaii Office of Elections: tab-separated precinct detail and statewide summary files. Precincts are assigned to
 * counties by rows in aliases.csv, and a county's votes are the sum of its precincts (mail plus in person). A
 * candidate is written "(X) NAME", and a joint ticket as "(X) NAME / For FIRST OFFICE / NAME / For SECOND OFFICE" on
 * separate lines; the ticket is shown as "NAME / NAME" and X is the party.
 */
import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import { HI_SUMMARY } from '../fetch/states-2026-group2.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

export function hiCandidate(label: string): { name: string; party: string } {
  const lines = label.split(/\r?\n/).map(clean).filter((s) => s !== '');
  const hit = /^\(([A-Z]+)\) (.+)$/.exec(lines[0] ?? '');
  if (hit === null) throw new Error(`Candidate without a party tag: "${clean(label)}"`);
  const names = [hit[2]!, ...lines.slice(1).filter((_l, i) => i % 2 === 1)];
  if (lines.length > 1 && (lines.length % 2 !== 0 || lines.some((l, i) => i % 2 === 1 && !l.startsWith('For ')))) {
    throw new Error(`Unexpected ticket layout: "${clean(label)}"`);
  }
  return { name: names.join(' / '), party: hit[1]! };
}

/** The rows of a tab-separated report, as objects keyed by the header line that contains the cell `headerCell`. */
export function hiTable(text: string, headerCell: string): Record<string, string>[] {
  const all = parse(text, { delimiter: '\t', relax_column_count: true, relax_quotes: true, skip_empty_lines: true, bom: true }) as string[][];
  const h = all.findIndex((r) => r.some((c) => c === headerCell));
  if (h < 0) throw new Error(`No "${headerCell}" header line`);
  // Header cells are written with a leading # and, for the first one, quotes.
  const header = all[h]!.map((c) => c.replace(/[#"]/g, '').trim());
  return all.slice(h + 1).map((r) => Object.fromEntries(header.map((k, i) => [k, r[i] ?? ''])));
}

export function hiRows(detail: Record<string, string>[], summary: Record<string, string>[], m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const sums = new Map<string, { unit: string; name: string; party: string; votes: number }>();
  const seen = new Set<string>();
  for (const r of detail) {
    if (clean(r.Contest_title) !== m.source_contest) continue;
    const { name, party } = hiCandidate(r.Candidate_name!);
    const ctx = `${m.source_contest} precinct ${r.Precinct_Name} ${r.Split_Name} ${name}`;
    once(seen, `${r.Precinct_Name}|${r.Split_Name}|${r.precinct_splitId}|${name}`, ctx);
    const mail = count(r['Mail votes'], ctx);
    const inPerson = count(r['In-Person votes'], ctx);
    if (mail === null || inPerson === null) throw new Error(`Blank vote cell at ${ctx}`);
    const unit = xw.resolve(m.source_id, m.state_po, r.Precinct_Name!);
    const key = `${unit}|${name}`;
    const sum = sums.get(key) ?? { unit, name, party, votes: 0 };
    sum.votes += mail + inPerson;
    sums.set(key, sum);
  }
  if (sums.size === 0) throw new Error(`${m.race_id}: no precinct rows for "${m.source_contest}"`);
  const rows: Row[] = [...sums.values()].map((s) => row(m, s.unit, s.name, s.party, s.votes));
  const statewide = summary
    .filter((r) => clean(r['Contest Title']) === m.source_contest)
    .map((r) => {
      const { name, party } = hiCandidate(r['Candidate Name']!);
      return stateRow(m, name, party, count(r['Total Votes'], `${m.race_id} statewide ${name}`));
    });
  return { rows, statewide };
}

const cache = new WeakMap<Buffer, Record<string, string>[]>();

export function hiAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const table = (name: string, headerCell: string) => {
    const data = read(name);
    let t = cache.get(data);
    if (t === undefined) {
      t = hiTable(data.toString('utf8'), headerCell);
      cache.set(data, t);
    }
    return t;
  };
  return hiRows(table(m.source_file, 'Contest_title'), table(HI_SUMMARY, 'Contest Title'), m, xw);
}
