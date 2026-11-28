/**
 * North Carolina State Board of Elections: the precinct results file (a zip holding one tab-separated file, every
 * contest, precinct and county) and the statewide file behind the Board's results site, used as the check total.
 */
import type { Crosswalk } from '../crosswalk.ts';
import { NC_STATEWIDE, NC_ZIP } from '../fetch/states-2026.ts';
import { readZip } from '../lib/zip.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

const MEMBER = 'results_pct_20261103.txt';
const ELECTION_DATE = '11/03/2026';
/** The vote columns whose sum is "Total Votes". */
const METHODS = ['Election Day', 'Early Voting', 'Absentee by Mail', 'Provisional'];

/** One line of the statewide file: contest name with its "(VOTE FOR n)", choice, party and votes. */
export interface NcStatewide {
  cnm: string;
  bnm: string;
  pty: string;
  vct: string;
}

export interface NcFiles {
  /** The precinct file's rows, header first. */
  precincts: string[][];
  statewide: NcStatewide[];
}

const cache = new WeakMap<Buffer, string[][]>();

export function ncFiles(zip: Buffer, statewide: Buffer): NcFiles {
  let precincts = cache.get(zip);
  if (precincts === undefined) {
    const entries = readZip(zip);
    if (entries.length !== 1 || entries[0]!.name !== MEMBER) throw new Error(`The North Carolina zip should hold only ${MEMBER}`);
    precincts = entries[0]!.data.toString('utf8').split(/\r?\n/).filter((l) => l !== '').map((l) => l.split('\t'));
    cache.set(zip, precincts);
  }
  return { precincts, statewide: JSON.parse(statewide.toString('utf8')) as NcStatewide[] };
}

/** County totals are the sum of every precinct row, including the administrative (non-geographic) precincts. */
export function ncRows(files: NcFiles, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const header = files.precincts[0] ?? [];
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`North Carolina precinct file: no ${name} column`);
    return i;
  };
  const [county, date, precinct, contest, choice, party, voteFor, total] = [
    'County', 'Election Date', 'Precinct', 'Contest Name', 'Choice', 'Choice Party', 'Vote For', 'Total Votes',
  ].map(col) as [number, number, number, number, number, number, number, number];
  const methods = METHODS.map(col);

  const seen = new Set<string>();
  const sums = new Map<string, { county: string; name: string; party: string; votes: number }>();
  for (const r of files.precincts.slice(1)) {
    if (r[contest] !== m.source_contest) continue;
    const where = `${r[county]} ${r[precinct]} ${m.source_contest} ${r[choice]}`;
    if (r.length !== header.length) throw new Error(`Wrong number of columns at ${where}`);
    if (r[date] !== ELECTION_DATE) throw new Error(`Unexpected election date at ${where}`);
    if (r[voteFor] !== '1') throw new Error(`${m.race_id}: vote-for-${r[voteFor]} contest`);
    once(seen, `${r[county]}|${r[precinct]}|${r[choice]}|${r[party]}`, where);
    const votes = count(r[total], where);
    const parts = methods.map((c) => count(r[c], where));
    if (votes === null || parts.some((v) => v === null) || parts.reduce<number>((s, v) => s + v!, 0) !== votes) {
      throw new Error(`Votes do not add up at ${where}`);
    }
    const key = `${r[county]}|${r[choice]}|${r[party]}`;
    const sum = sums.get(key) ?? { county: clean(r[county]), name: clean(r[choice]), party: clean(r[party]), votes: 0 };
    sum.votes += votes;
    sums.set(key, sum);
  }
  if (sums.size === 0) throw new Error(`${m.race_id}: no rows for contest "${m.source_contest}"`);
  const rows: Row[] = [...sums.values()].map((s) => row(m, xw.resolve(m.source_id, m.state_po, s.county), s.name, s.party, s.votes));

  const wanted = `${m.source_contest} (VOTE FOR 1)`;
  const statewide = files.statewide
    .filter((s) => s.cnm === wanted)
    .map((s) => {
      const votes = count(s.vct, `statewide ${wanted} ${s.bnm}`);
      return stateRow(m, clean(s.bnm), clean(s.pty), votes);
    });
  if (statewide.length === 0) throw new Error(`${m.race_id}: the statewide file has no contest "${wanted}"`);
  return { rows, statewide };
}

export function ncAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return ncRows(ncFiles(read(NC_ZIP), read(NC_STATEWIDE)), m, xw);
}
