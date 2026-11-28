import type { Crosswalk } from '../crosswalk.ts';
import { VT_ELECTION_FILE } from '../fetch/states-2026.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, partyWords, row, stateRow, type ReadFile } from './state-common.ts';

const WRITE_IN = ['Write-in', 'W'] as const;

interface VtElection {
  electionDetails: { isOfficial: boolean };
  townDistricts: { townId: number; countyName: string }[];
}

interface VtPlace {
  tid: number;
  tn: string;
  repd: string | null;
  send: string | null;
  /** Ballots counted for the contest, blank votes, and spoiled (over) votes. */
  sc: number;
  bv: number;
  sv: number;
  rc: { cn: string; pn: string; vc: number }[];
  wc: { vc: number }[];
}

interface VtResults {
  d: { o: { on: string; vf: number; cs: VtPlace[] }[] }[];
}

/** Town id -> county name, as the election file lists it. A town in two counties is an error. */
export function vtTownCounties(election: VtElection): Map<number, string> {
  const out = new Map<number, string>();
  for (const t of election.townDistricts) {
    const had = out.get(t.townId);
    if (had !== undefined && had !== t.countyName) throw new Error(`Vermont town ${t.townId} is listed in ${had} and ${t.countyName}`);
    out.set(t.townId, t.countyName);
  }
  return out;
}

/**
 * Vermont Secretary of State: each statewide office by town (a town split between House or Senate districts has one
 * entry per part), plus a "state wide" entry with town id 0. Towns roll up to counties by the election file's town list.
 * Every entry must reconcile: ballots = named votes + write-ins + blank + spoiled.
 */
export function vtRows(electionJson: string, resultsJson: string, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const counties = vtTownCounties(JSON.parse(electionJson) as VtElection);
  const offices = (JSON.parse(resultsJson) as VtResults).d.flatMap((p) => p.o).filter((o) => clean(o.on) === m.source_contest);
  if (offices.length !== 1) throw new Error(`${m.race_id}: ${offices.length} offices named "${m.source_contest}"`);
  const office = offices[0]!;
  if (office.vf !== 1) throw new Error(`${m.race_id}: vote for ${office.vf}; ballots cannot be reconciled`);
  const rows: Row[] = [];
  const statewide: Row[] = [];
  const places = new Set<string>();
  for (const p of office.cs) {
    const ctx = `${m.source_contest} ${p.tn}`;
    const place = `${p.tid}|${p.repd}|${p.send}`;
    if (places.has(place)) throw new Error(`Repeated row at ${ctx}`);
    places.add(place);
    let unit: string | null = null;
    if (p.tid !== 0) {
      const county = counties.get(p.tid);
      if (county === undefined) throw new Error(`Unmatched geography label "${p.tn}": town ${p.tid} has no county in the election file`);
      unit = xw.resolve(m.source_id, m.state_po, county);
    }
    const out = (candidate: string, party: string, votes: number | null) =>
      unit === null ? statewide.push(stateRow(m, candidate, party, votes)) : rows.push(row(m, unit, candidate, party, votes));
    let named = 0;
    for (const c of p.rc) {
      const v = count(c.vc, `${ctx} ${c.cn}`)!;
      named += v;
      out(clean(c.cn), partyWords(c.pn), v);
    }
    // Write-ins: the "other write-in" line plus each name the town recorded; they do not overlap.
    const writeIns = p.wc.reduce((s, w) => s + count(w.vc, `${ctx} write-in`)!, 0);
    if (named + writeIns + p.bv + p.sv !== p.sc) throw new Error(`${ctx}: ${named + writeIns + p.bv + p.sv} votes accounted for, ${p.sc} ballots`);
    out(...WRITE_IN, writeIns);
  }
  if (statewide.length === 0) throw new Error(`${m.race_id}: no statewide entry`);
  return { rows, statewide };
}

export function vtAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return vtRows(read(VT_ELECTION_FILE).toString('utf8'), read(m.source_file).toString('utf8'), m, xw);
}
