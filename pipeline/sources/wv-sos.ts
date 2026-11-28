/**
 * West Virginia results reporting service: detail.xml gives, for each candidate, the county votes of each vote
 * method (summed here) and summary.csv gives each candidate's party and statewide votes.
 */
import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import { WV_SUMMARY } from '../fetch/states-2026-group2.ts';
import { readZip } from '../lib/zip.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attr = (attrs: string, name: string) => decode(new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1] ?? '');
/** Elements with a closing tag; `<VoteType .../>` without one has no counties. */
const blocks = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<${name}(\\s[^>]*?)(?<!/)>([\\s\\S]*?)</${name}>`, 'g'))].map((x) => ({ attrs: x[1]!, body: x[2]! }));

export function wvRows(detailXml: string, summaryCsv: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const contests = blocks(detailXml, 'Contest').filter((c) => clean(attr(c.attrs, 'text')) === m.source_contest);
  if (contests.length !== 1) throw new Error(`${m.race_id}: ${contests.length} contests named "${m.source_contest}"`);
  if (attr(contests[0]!.attrs, 'voteFor') !== '1') throw new Error(`${m.race_id}: not a vote-for-one contest`);
  const summary = (parse(summaryCsv, { columns: true, skip_empty_lines: true, bom: true }) as Record<string, string>[]).filter(
    (r) => clean(r['contest name']) === `${m.source_contest} (Vote For 1)`,
  );
  const parties = new Map(summary.map((r) => [clean(r['choice name']), clean(r['party name'])]));
  if (parties.size !== summary.length) throw new Error(`${m.race_id}: a candidate is listed twice in the summary`);

  const choices = blocks(contests[0]!.body, 'Choice');
  if (choices.length !== parties.size) throw new Error(`${m.race_id}: candidates differ between the detail and summary reports`);
  const rows: Row[] = [];
  for (const choice of choices) {
    const name = clean(attr(choice.attrs, 'text'));
    const party = parties.get(name);
    if (party === undefined) throw new Error(`${m.race_id}: "${name}" is not in the summary report`);
    const sums = new Map<string, number>();
    const seen = new Set<string>();
    for (const method of blocks(choice.body, 'VoteType')) {
      let methodSum = 0;
      for (const [, attrs] of method.body.matchAll(/<County(\s[^>]*?)\/>/g)) {
        const county = attr(attrs!, 'name');
        const ctx = `${m.race_id} ${name} ${attr(method.attrs, 'name')} ${county}`;
        once(seen, `${attr(method.attrs, 'name')}|${county}`, ctx);
        const v = count(attr(attrs!, 'votes'), ctx);
        if (v === null) throw new Error(`Blank vote value at ${ctx}`);
        methodSum += v;
        sums.set(county, (sums.get(county) ?? 0) + v);
      }
      if (String(methodSum) !== attr(method.attrs, 'votes')) throw new Error(`${m.race_id}: ${name} ${attr(method.attrs, 'name')} counties do not add up`);
    }
    for (const [county, v] of sums) rows.push(row(m, xw.resolve(m.source_id, m.state_po, county), name, party, v));
  }
  const statewide = summary.map((r) =>
    stateRow(m, clean(r['choice name']), clean(r['party name']), count(r['total votes'], `${m.race_id} summary ${r['choice name']}`)),
  );
  return { rows, statewide };
}

/** The one file inside a report zip. */
export function wvReport(zip: Buffer): string {
  const entries = readZip(zip);
  if (entries.length !== 1) throw new Error(`Expected one file in the West Virginia report zip, found ${entries.length}`);
  return entries[0]!.data.toString('utf8');
}

export function wvAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return wvRows(wvReport(read(m.source_file)), wvReport(read(WV_SUMMARY)), m, xw);
}
