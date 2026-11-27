import { parse } from 'csv-parse/sync';
import { parseVotes } from './pushbuild.ts';
import type { ReferenceRow } from '../types.ts';

export const REFERENCE_COLUMNS = [
  'race_id',
  'candidate_match',
  'votes',
  'total_votes',
  'status',
  'source_url',
  'retrieved',
  'note',
] as const;

/** State-file rows that are not a named person: buckets, blanks and scatter. */
const NOT_A_PERSON = new Set(['WRITE-IN', 'WRITE IN', 'SCATTERING', 'OTHER WRITE INS', 'OTHER CANDIDATES', 'OTHER', 'NONE OF THESE CANDIDATES', 'UNDERVOTES', 'OVERVOTES', 'VOID', 'BLANK', 'SPOILED', 'TOTAL VOTES CAST']);

const SUFFIXES = new Set(['JR', 'SR', 'II', 'III', 'IV']);

/** Surname of "LAST, FIRST" or "FIRST [MIDDLE] LAST [JR.]" in upper case. */
export function surnameOf(cand: string): string {
  if (cand.includes(',')) return cand.split(',')[0]!.trim().toUpperCase();
  const words = cand.trim().toUpperCase().split(/\s+/);
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1]!.replace(/[.,]/g, ''))) words.pop();
  return words[words.length - 1]!;
}

/** "LAST, FIRST M." becomes "FIRST M LAST"; "FIRST M LAST" stays. Upper case, no periods. */
export function fullName(cand: string): string {
  const n = cand.trim().toUpperCase();
  const flipped = n.includes(',') ? `${n.slice(n.indexOf(',') + 1).trim()} ${n.slice(0, n.indexOf(',')).trim()}` : n;
  return flipped.replace(/[.,]/g, '').replace(/s+/g, ' ').trim();
}

/**
 * Independent statewide totals from the MEDSL state file, for named candidates. A named write-in counts
 * (New York lists a presidential candidate as a write-in that the county file lists as a candidate line);
 * generic write-in, scatter and blank rows do not.
 * Mode rule: use TOTAL if present for that candidate, otherwise sum all modes.
 * candidate_match is the surname, matched against candidate names in Tier 2. When two candidates in
 * one race share a surname, the full name is used instead so each still has exactly one match.
 * `special` picks the special-election rows of a state that had two Senate races.
 * status is `certified` only when none of the rows is flagged unofficial by MEDSL.
 */
export function medslReference(
  csvText: string,
  q: {
    race_id: string;
    state_po: string;
    office: string;
    special?: boolean;
    source_url: string;
    retrieved: string;
    commit: string;
  },
): ReferenceRow[] {
  const src = parse(csvText, { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const inRace = src.filter(
    (r) =>
      r.state_po === q.state_po &&
      r.office === q.office &&
      r.stage === 'GEN' &&
      (r.special ?? 'FALSE').toUpperCase() === (q.special === true ? 'TRUE' : 'FALSE'),
  );
  const status = inRace.length > 0 && inRace.every((r) => r.unofficial === 'FALSE') ? 'certified' : 'unofficial';
  const mine = inRace.filter((r) => !NOT_A_PERSON.has(r.candidate!.trim().toUpperCase()));
  const byCand = new Map<string, Record<string, string>[]>();
  for (const r of mine) {
    const list = byCand.get(r.candidate!) ?? [];
    list.push(r);
    byCand.set(r.candidate!, list);
  }
  const out: ReferenceRow[] = [];
  for (const [cand, rs] of byCand) {
    // One candidate can have several TOTAL rows (fusion: a party line and a Working Families line); all are summed.
    const totalRows = rs.filter((r) => r.mode === 'TOTAL');
    const use = totalRows.length > 0 ? totalRows : rs;
    let votes = 0;
    for (const r of use) {
      const v = parseVotes(r.votes!, `${q.state_po} ${cand}`);
      if (v === null) throw new Error(`MEDSL reference value suppressed for ${cand}`);
      votes += v;
    }
    const totals = new Set(rs.map((r) => r.totalvotes));
    if (totals.size !== 1) throw new Error(`MEDSL totalvotes disagree for ${cand}`);
    const sameSurname = [...byCand.keys()].filter((c) => surnameOf(c) === surnameOf(cand)).length > 1;
    out.push({
      race_id: q.race_id,
      candidate_match: sameSurname ? fullName(cand) : surnameOf(cand),
      votes: String(votes),
      total_votes: [...totals][0]!,
      status,
      source_url: q.source_url,
      retrieved: q.retrieved,
      note: `MEDSL ${rs[0]!.version}, upstream commit ${q.commit}. total_votes is MEDSL's own total and is not enforced.`,
    });
  }
  return out.sort((a, b) => (a.candidate_match < b.candidate_match ? -1 : 1));
}
