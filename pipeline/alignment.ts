/**
 * Owner-approved party alignment (data/overrides/alignment.csv, MASTER_PLAN §9 item 5): which side a candidate counts
 * on in margin views when that differs from the party the source lists. `O` means neither side. The source's party
 * and group are never changed, and every aligned race says so in its method note.
 */
import type { RaceFile } from './types.ts';

export interface AlignmentRow {
  race_id: string;
  candidate_id: string;
  aligned: 'D' | 'R' | 'O';
  /** Date the owner approved the row, YYYY-MM-DD. */
  approved: string;
}

const SIDES: Record<string, string> = { D: 'on the Democratic side', R: 'on the Republican side', O: 'on neither side' };

function mine(race: RaceFile, rows: readonly AlignmentRow[]): AlignmentRow[] {
  const own = rows.filter((r) => r.race_id === race.race_id);
  const seen = new Set<string>();
  for (const r of own) {
    const where = `alignment.csv ${r.race_id} ${r.candidate_id}`;
    if (!race.candidates.some((c) => c.candidate_id === r.candidate_id)) throw new Error(`${where}: candidate is not in the race`);
    if (seen.has(r.candidate_id)) throw new Error(`${where}: listed twice`);
    seen.add(r.candidate_id);
    if (SIDES[r.aligned] === undefined) throw new Error(`${where}: aligned must be D, R or O`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.approved)) throw new Error(`${where}: no approved date`);
  }
  return own;
}

/** A copy of the race with `aligned` set on the listed candidates. */
export function applyAlignment(race: RaceFile, rows: readonly AlignmentRow[]): RaceFile {
  const own = new Map(mine(race, rows).map((r) => [r.candidate_id, r.aligned]));
  if (own.size === 0) return race;
  return { ...race, candidates: race.candidates.map((c) => ({ ...c, aligned: own.get(c.candidate_id) ?? c.aligned })) };
}

/** The sentence shown with an aligned race, or null when none of its candidates is listed. */
export function alignmentNote(race: RaceFile, rows: readonly AlignmentRow[]): string | null {
  const parts = mine(race, rows).map((r) => {
    const c = race.candidates.find((x) => x.candidate_id === r.candidate_id)!;
    return `${c.name} (listed as ${c.party}) counts ${SIDES[r.aligned]}`;
  });
  return parts.length === 0 ? null : `Site owner’s choice for margin views, not a party label from the source: ${parts.join('; ')}.`;
}
