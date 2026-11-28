/**
 * DC Board of Elections: a CSV with every precinct's votes and an XML report with the citywide totals. The map has
 * one unit, so precincts are summed. Candidate names carry the party in front ("XYZ Name"), which is removed when it
 * equals the party column. Over votes and under votes are not votes.
 */
import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import { DC_TOTALS } from '../fetch/states-2026-group2.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

const NOT_VOTES = new Set(['OVER VOTES', 'UNDER VOTES']);
const UNIT_LABEL = 'District of Columbia';

function candidate(label: string, party: string): string {
  const name = clean(label);
  return party !== '' && name.startsWith(`${party} `) ? name.slice(party.length + 1) : name;
}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const element = (xml: string, name: string) => decode(new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '');

export function dcRows(csvText: string, xml: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const src = parse(csvText, { columns: true, skip_empty_lines: true, bom: true }) as Record<string, string>[];
  const sums = new Map<string, { party: string; votes: number }>();
  const seen = new Set<string>();
  for (const r of src) {
    if (clean(r.ContestName) !== m.source_contest) continue;
    const label = clean(r.Candidate);
    if (NOT_VOTES.has(label)) continue;
    const party = clean(r.Party);
    const name = candidate(label, party);
    const ctx = `${m.source_contest} precinct ${r.PrecinctNumber} ${name}`;
    once(seen, `${r.PrecinctNumber}|${name}`, ctx);
    const v = count(r.Votes, ctx);
    if (v === null) throw new Error(`Blank vote cell at ${ctx}`);
    const sum = sums.get(name) ?? { party, votes: 0 };
    sum.votes += v;
    sums.set(name, sum);
  }
  if (sums.size === 0) throw new Error(`${m.race_id}: no rows for contest "${m.source_contest}"`);
  const unit = xw.resolve(m.source_id, m.state_po, UNIT_LABEL);
  const rows: Row[] = [...sums].map(([name, s]) => row(m, unit, name, s.party, s.votes));

  const blocks = xml.split('<ContestDataExportViewModel>').filter((b) => clean(element(b, 'ContestName')) === m.source_contest);
  if (blocks.length !== 1) throw new Error(`${m.race_id}: ${blocks.length} contests named "${m.source_contest}" in the citywide report`);
  const statewide: Row[] = [];
  for (const [, body] of blocks[0]!.matchAll(/<ElectionDataExportViewModel>([\s\S]*?)<\/ElectionDataExportViewModel>/g)) {
    const label = clean(element(body!, 'Candidate'));
    if (NOT_VOTES.has(label)) continue;
    const party = clean(element(body!, 'Party'));
    statewide.push(stateRow(m, candidate(label, party), party, count(element(body!, 'Votes'), `${m.race_id} citywide ${label}`)));
  }
  return { rows, statewide };
}

export function dcAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return dcRows(read(m.source_file).toString('utf8'), read(DC_TOTALS).toString('utf8'), m, xw);
}
