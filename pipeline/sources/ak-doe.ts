import { parse } from 'csv-parse/sync';
import type { Crosswalk } from '../crosswalk.ts';
import { STATEWIDE_UNIT, type AdapterResult, type RaceMapRow, type Row } from '../types.ts';
import { parseVotes } from './pushbuild.ts';

/** Precinct labels that name their district: "01-600 Name" and "District 1 - Absentee" (also "District 1  - Question"). */
const PRECINCT = /^(\d{2})-\d{3} /;
const DISTRICT_BALLOTS = /^District (\d{1,2}) +- (?:Absentee|Early Voting|Question)$/;

/** District number written in a precinct label, or null. Strict patterns only; never a guess. */
export function akDistrictOf(label: string): number | null {
  const m = PRECINCT.exec(label) ?? DISTRICT_BALLOTS.exec(label);
  return m === null ? null : Number(m[1]);
}

const WRITE_IN = { candidate: 'Write-in', party: 'W' } as const;

const COUNT_COLUMNS = ['total_ballots', 'total_under_votes', 'total_over_votes'] as const;

/**
 * Alaska Division of Elections "results by precinct" CSV, for the one contest named by the race_map row. Values are
 * first-choice votes.
 * - A label that names a district resolves to the unit "District N". Any other label (HD99, the federal overseas
 *   absentee ballots) must have a row in aliases.csv; an unknown label throws.
 * - Every precinct that votes in a "House District N" contest must say district N in its label, which checks the
 *   label rule against the file itself.
 * - The file lists no write-in line. Per precinct, write-ins = ballots - undervotes - overvotes - named votes.
 * `statewide` is the summary report's statewide totals for the race, when they are on file.
 */
export function akDoeAdapter(csvText: string, m: RaceMapRow, xw: Crosswalk, statewide: Row[] = []): AdapterResult {
  const src = parse(csvText, { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const unitOf = (label: string): string => {
    const d = akDistrictOf(label);
    return xw.resolve(m.source_id, m.state_po, d === null ? label : `District ${d}`);
  };

  for (const r of src) {
    const house = /^House District (\d+)$/.exec(r.Contest_title!);
    if (house !== null && akDistrictOf(r.Precinct_name!) !== Number(house[1])) {
      throw new Error(`Precinct "${r.Precinct_name}" votes in ${r.Contest_title} but its label does not say that district`);
    }
  }

  const rows: Row[] = [];
  const precincts = new Map<string, { counts: (number | null)[]; named: number | null; names: Set<string> }>();
  for (const r of src) {
    if (r.Contest_title !== m.source_contest) continue;
    const label = r.Precinct_name!;
    const ctx = `${m.source_contest} ${label} ${r.candidate_name}`;
    const votes = parseVotes(r.total_votes!, ctx);
    const counts = COUNT_COLUMNS.map((c) => parseVotes(r[c]!, `${ctx} ${c}`));
    let p = precincts.get(label);
    if (p === undefined) {
      p = { counts, named: 0, names: new Set() };
      precincts.set(label, p);
    }
    if (counts.some((c, i) => c !== p.counts[i])) throw new Error(`Ballot counts differ between rows at ${ctx}`);
    if (p.names.has(r.candidate_name!)) throw new Error(`Repeated row at ${ctx}`);
    p.names.add(r.candidate_name!);
    p.named = p.named === null || votes === null ? null : p.named + votes;
    rows.push({ race_id: m.race_id, unit_id: unitOf(label), candidate: r.candidate_name!, party: r.Party_Code!, votes });
  }
  if (precincts.size === 0) throw new Error(`${m.race_id}: no rows for contest "${m.source_contest}"`);

  for (const [label, p] of precincts) {
    const [ballots, under, over] = p.counts;
    let writeIn: number | null = null;
    if (ballots != null && under != null && over != null && p.named !== null) {
      writeIn = ballots - under - over - p.named;
      if (writeIn < 0) throw new Error(`${m.race_id}: more votes than ballots at "${label}"`);
    }
    rows.push({ race_id: m.race_id, unit_id: unitOf(label), ...WRITE_IN, votes: writeIn });
  }
  return { rows, statewide };
}

/** Statewide totals copied from the summary report (data/reference/ak_summary_totals.csv) as STATE rows. */
export function akSummaryRows(csvText: string, raceId: string): Row[] {
  return (parse(csvText, { columns: true, skip_empty_lines: true }) as Record<string, string>[])
    .filter((r) => r.race_id === raceId)
    .map((r) => ({ race_id: raceId, unit_id: STATEWIDE_UNIT, candidate: r.candidate!, party: r.party!, votes: parseVotes(r.votes!, `${raceId} ${r.candidate}`) }));
}
