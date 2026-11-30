/**
 * Reads statewide and national presidential totals from the Federal Election Commission's workbooks. 2008 to 2020
 * use "Table 2" (electoral and popular vote by state); 2024 has one sheet with a column per candidate.
 */
import { readXls, type Cell, type Sheet } from '../lib/xls.ts';
import { readXlsx } from '../lib/xlsx.ts';

export interface PartyTotals {
  dem: number;
  rep: number;
  total: number;
}

export interface FecPresidential {
  national: PartyTotals;
  /** By state postal code. */
  states: Map<string, PartyTotals>;
}

const text = (c: Cell | undefined) => String(c ?? '').trim();

interface Columns {
  dem: number;
  rep: number;
  total: number;
  /** First row after the header. */
  start: number;
}

/** "Table 2": a header row ending in "Total Vote", with the popular-vote columns marked (D) and (R) after any electoral ones. */
function tableColumns(rows: Sheet['rows']): Columns {
  for (const [i, row] of rows.entries()) {
    const head = Array.from(row, text);
    const total = head.indexOf('Total Vote');
    const last = (tag: string) => head.reduce((at, h, c) => (h.endsWith(tag) ? c : at), -1);
    const dem = last('(D)');
    const rep = last('(R)');
    if (total >= 0 && dem >= 0 && rep >= 0) return { dem, rep, total, start: i + 1 };
  }
  throw new Error('Federal results table: header row not found');
}

/** 2024: "ELECTORAL VOTE: <name> (D|R)" headers say which candidate column belongs to which party. */
function candidateColumns(rows: Sheet['rows']): Columns {
  for (const [i, row] of rows.entries()) {
    const head = Array.from(row, text);
    const total = head.indexOf('TOTAL VOTES');
    if (total < 0) continue;
    const column = (party: 'D' | 'R'): number => {
      const tag = head.map((h) => new RegExp(`^ELECTORAL VOTE: (.+) \\(${party}\\)$`).exec(h)).find((m) => m !== null);
      const at = tag ? head.indexOf(tag[1]!) : -1;
      if (at < 0) throw new Error(`Federal results table: no popular-vote column for party ${party}`);
      return at;
    };
    return { dem: column('D'), rep: column('R'), total, start: i + 1 };
  }
  throw new Error('Federal results table: header row not found');
}

/** The state table of 2008 to 2020, and the single sheet of 2024. */
const TABLE = /Electoral\s*&\s*Pop(ular)?\s+Vote/i;
const SINGLE = /PRES GE RESULTS/i;

export function parseFecPresidential(bytes: Uint8Array): FecPresidential {
  const old = bytes[0] === 0xd0;
  const wanted = (name: string) => TABLE.test(name) || SINGLE.test(name);
  const book = old ? readXls(bytes, { formulaResults: true }) : readXlsx(bytes, wanted);
  const table = book.find((s) => TABLE.test(s.name));
  const sheet = table ?? book.find((s) => SINGLE.test(s.name));
  if (sheet === undefined) throw new Error('No presidential results sheet in the federal workbook');
  const cols = table === undefined ? candidateColumns(sheet.rows) : tableColumns(sheet.rows);

  const read = (row: (Cell | undefined)[], where: string): PartyTotals => {
    const num = (c: number) => {
      const v = row[c];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error(`Federal results ${where}: "${text(v)}" is not a vote count`);
      return v;
    };
    return { dem: num(cols.dem), rep: num(cols.rep), total: num(cols.total) };
  };
  const states = new Map<string, PartyTotals>();
  let national: PartyTotals | undefined;
  for (const row of sheet.rows.slice(cols.start)) {
    // An asterisk after a state code marks a footnote (electoral votes split by district).
    const label = text(row[0]).replace(/^([A-Z]{2})\*+$/, '$1');
    if (/^[A-Z]{2}$/.test(label)) {
      if (states.has(label)) throw new Error(`Federal results: ${label} appears twice`);
      states.set(label, read(row, label));
    } else if (/^Total:$/i.test(label)) national = read(row, 'national total');
  }
  if (national === undefined) throw new Error('Federal results: national total row not found');
  if (states.size !== 51) throw new Error(`Federal results: expected 51 states and DC, found ${states.size}`);
  for (const key of ['dem', 'rep', 'total'] as const) {
    const sum = [...states.values()].reduce((a, s) => a + s[key], 0);
    if (sum !== national[key]) throw new Error(`Federal results: states add to ${sum} ${key} votes, the national row says ${national[key]}`);
  }
  return { national, states };
}
