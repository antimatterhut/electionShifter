/**
 * Kentucky results site (HTML). The county breakdown of a contest has one table per county; the statewide page has
 * one table per contest. A candidate row carries a party number instead of a party name. The numbers below are the
 * ones this contest uses; the tests check them against the party printed in an official county recap.
 */
import type { Crosswalk } from '../crosswalk.ts';
import { KY_STATEWIDE } from '../fetch/states-2026-group2.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

export const KY_PARTY: Readonly<Record<string, string>> = { '1': 'DEM', '2': 'REP', '10': 'KY', '': '' };

const decode = (s: string) =>
  s.replace(/&#x([0-9A-Fa-f]+);/g, (_a, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_a, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The tables of a page: each one's heading and candidate rows. */
function tables(html: string): { head: string; rows: { name: string; party: string; votes: string }[] }[] {
  return html.split('<div class="divTableHeading">').slice(1).map((block) => {
    const head = clean(decode(/<div class="divTableHeadCell"[^>]*>([^<]*)/.exec(block)?.[1] ?? ''));
    // Rows hidden behind the page's "Show All" button carry an extra class and a style before the party number.
    const found = block.matchAll(
      /<div class="divTableRow resultTableRow[^"]*"[^>]*?partyid="(\d*)">\s*<div class="divTableCell candidateCell">([^<]*)<\/div>[\s\S]*?<div class="divTableCell dataCell">\s*([\d,]+) - /g,
    );
    return { head, rows: [...found].map((x) => ({ party: x[1]!, name: clean(decode(x[2]!)), votes: x[3]! })) };
  });
}

function party(id: string, context: string): string {
  const p = KY_PARTY[id];
  if (p === undefined) throw new Error(`Unknown Kentucky party number ${id} at ${context}`);
  return p;
}

export function kyRows(countyHtml: string, statewideHtml: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const title = clean(decode(/<h3[^>]*>([^<]*)<\/h3>/.exec(countyHtml)?.[1] ?? ''));
  if (title !== m.source_contest) throw new Error(`${m.race_id}: the county page is for "${title}"`);
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const t of tables(countyHtml)) {
    const unit = xw.resolve(m.source_id, m.state_po, t.head);
    once(seen, unit, `${m.race_id} ${t.head}`);
    if (t.rows.length === 0) throw new Error(`${m.race_id}: no candidates for ${t.head}`);
    for (const r of t.rows) {
      const ctx = `${m.race_id} ${t.head} ${r.name}`;
      rows.push(row(m, unit, r.name, party(r.party, ctx), count(r.votes, ctx)));
    }
  }
  const mine = tables(statewideHtml).filter((t) => t.head === m.source_contest);
  if (mine.length !== 1) throw new Error(`${m.race_id}: ${mine.length} statewide tables for "${m.source_contest}"`);
  const statewide = mine[0]!.rows.map((r) => stateRow(m, r.name, party(r.party, `${m.race_id} statewide ${r.name}`), count(r.votes, `${m.race_id} statewide ${r.name}`)));
  return { rows, statewide };
}

export function kyAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return kyRows(read(m.source_file).toString('utf8'), read(KY_STATEWIDE).toString('utf8'), m, xw);
}
