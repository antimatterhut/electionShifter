/** Helpers shared by the adapters for state election office files (Phase 16). */
import { STATEWIDE_UNIT, type RaceMapRow, type Row } from '../types.ts';
import { parseVotes } from './pushbuild.ts';

/** Reads one file of the raw snapshot the race_map row points into. */
export type ReadFile = (name: string) => Buffer;

/** Trim and collapse spaces: the sources pad names and break titles over two lines. */
export function clean(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/** A vote count written as a number or as text, with or without thousands separators. Blank is null. */
export function count(v: unknown, context: string): number | null {
  return parseVotes(String(v ?? '').replace(/(?<=\d),(?=\d{3})/g, ''), context);
}

/** Party words the shared party table does not know, rewritten to ones it does. Other values pass through. */
export function partyWords(party: string): string {
  return clean(party)
    .toUpperCase()
    .replace(/\bDEMOCRAT(IC)?( PARTY)?$|\bDEMOCRATIC(?=\/)/, 'DEM')
    .replace(/\bREPUBLICAN( PARTY)?$|\bREPUBLICAN(?=\/)/, 'REP')
    .replace(/^INDEPENDENT$/, 'IND')
    .replace(/^LIBERTARIAN PARTY$/, 'LIB')
    .replace(/^GREEN PARTY$/, 'GRN');
}

export function row(m: RaceMapRow, unit_id: string, candidate: string, party: string, votes: number | null): Row {
  return { race_id: m.race_id, unit_id, candidate, party, votes };
}

export function stateRow(m: RaceMapRow, candidate: string, party: string, votes: number | null): Row {
  return row(m, STATEWIDE_UNIT, candidate, party, votes);
}

/** Each unit may report each candidate once. */
export function once(seen: Set<string>, key: string, context: string): void {
  if (seen.has(key)) throw new Error(`Repeated row at ${context}`);
  seen.add(key);
}
