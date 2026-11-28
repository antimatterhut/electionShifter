/**
 * North Dakota results service (JSON): the election description names the counties, the contest list names each
 * contest's candidates and parties, and the results give votes by county and statewide, keyed by those ids.
 */
import type { Crosswalk } from '../crosswalk.ts';
import { ND_CONTESTS, ND_ELECTION } from '../fetch/states-2026-group2.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, row, stateRow, type ReadFile } from './state-common.ts';

interface Choice {
  choiceID: string;
  totalVotes: number;
}
interface Tally {
  totalVotes: number;
  choices: Choice[];
  writeInChoices?: unknown[];
  writeinChoices?: unknown[];
}
export interface NdFiles {
  election: { response: { districts: { counties: Record<string, { locationName: string }> } } };
  contests: { response: { contests: Record<string, { contestName: string; voteFor: number; choices: Record<string, { name: string; partyID: string }> }> } };
  results: { response: { contests: Record<string, Tally & { locations: Record<string, Tally> }> } };
}

export function ndRows(files: NdFiles, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const hits = Object.entries(files.contests.response.contests).filter(([, c]) => clean(c.contestName) === m.source_contest);
  if (hits.length !== 1) throw new Error(`${m.race_id}: ${hits.length} contests named "${m.source_contest}"`);
  const [id, contest] = hits[0]!;
  if (contest.voteFor !== 1) throw new Error(`${m.race_id}: vote-for-${contest.voteFor} contest`);
  const result = files.results.response.contests[id];
  if (result === undefined) throw new Error(`${m.race_id}: no results for contest ${id}`);

  /** Every listed candidate exactly once, adding up to the tally's own total. */
  const votes = (t: Tally, where: string) => {
    if ((t.writeInChoices?.length ?? 0) + (t.writeinChoices?.length ?? 0) > 0) throw new Error(`${m.race_id}: separate write-in rows at ${where}`);
    const ids = t.choices.map((c) => c.choiceID);
    if (new Set(ids).size !== ids.length || ids.length !== Object.keys(contest.choices).length) throw new Error(`${m.race_id}: candidate list differs at ${where}`);
    if (t.choices.reduce((s, c) => s + c.totalVotes, 0) !== t.totalVotes) throw new Error(`${m.race_id}: votes do not add up at ${where}`);
    return t.choices.map((c) => {
      const who = contest.choices[c.choiceID];
      if (who === undefined) throw new Error(`${m.race_id}: unknown candidate ${c.choiceID} at ${where}`);
      if (!Number.isInteger(c.totalVotes) || c.totalVotes < 0) throw new Error(`${m.race_id}: bad vote value at ${where}`);
      return { name: clean(who.name), party: clean(who.partyID), votes: c.totalVotes };
    });
  };

  const rows: Row[] = [];
  const names = files.election.response.districts.counties;
  for (const [location, tally] of Object.entries(result.locations)) {
    const county = names[location];
    if (county === undefined) throw new Error(`${m.race_id}: unknown county id ${location}`);
    const unit = xw.resolve(m.source_id, m.state_po, county.locationName);
    for (const v of votes(tally, county.locationName)) rows.push(row(m, unit, v.name, v.party, v.votes));
  }
  return { rows, statewide: votes(result, 'statewide').map((v) => stateRow(m, v.name, v.party, v.votes)) };
}

const cache = new WeakMap<Buffer, unknown>();

export function ndAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const parsed = <T>(name: string) => {
    const data = read(name);
    if (!cache.has(data)) cache.set(data, JSON.parse(data.toString('utf8')));
    return cache.get(data) as T;
  };
  return ndRows({ election: parsed(ND_ELECTION), contests: parsed(ND_CONTESTS), results: parsed(m.source_file) }, m, xw);
}
