// Race list helpers for the picker. Pure; no DOM. Everything comes from the manifest.
import type { RaceMeta } from './types.ts';

/** Display order of offices within a year. Unknown offices sort after these, by label. */
const OFFICE_ORDER = [
  'president',
  'us-senate',
  'governor',
  'lt-governor',
  'attorney-general',
  'comptroller',
  'land-commissioner',
  'agriculture-commissioner',
  'railroad-commissioner',
  'supreme-court',
  'court-of-criminal-appeals',
  'fifteenth-court-of-appeals',
];

function rank(office: string): number {
  const i = OFFICE_ORDER.indexOf(office);
  return i === -1 ? OFFICE_ORDER.length : i;
}

/** Races sorted by year (newest first), then office order, then label. */
export function sortRaces(races: readonly RaceMeta[]): RaceMeta[] {
  return [...races].sort(
    (a, b) =>
      b.year - a.year ||
      rank(a.office) - rank(b.office) ||
      (a.office_label < b.office_label ? -1 : a.office_label > b.office_label ? 1 : 0) ||
      (a.race_id < b.race_id ? -1 : 1),
  );
}

/** Step 1 of the picker: distinct years, newest first. */
export function yearsOf(races: readonly RaceMeta[]): number[] {
  return [...new Set(races.map((r) => r.year))].sort((a, b) => b - a);
}

/** Step 2 of the picker: the races held in one year. */
export function racesInYear(races: readonly RaceMeta[], year: number): RaceMeta[] {
  return sortRaces(races.filter((r) => r.year === year));
}

/**
 * The race to select after the year changes: the same office (and seat) if the new year has it,
 * otherwise the first race of that year.
 */
export function raceAfterYearChange(
  races: readonly RaceMeta[],
  current: RaceMeta,
  year: number,
): RaceMeta | null {
  const inYear = racesInYear(races, year);
  return (
    inYear.find((r) => r.office === current.office && r.seat === current.seat) ?? inYear[0] ?? null
  );
}

/**
 * The newest "as of" date among the races on screen (ISO dates, so text order is date order), or null for none.
 */
export function lastUpdated(races: readonly Pick<RaceMeta, 'as_of'>[]): string | null {
  return races.map((r) => r.as_of).sort().pop() ?? null;
}

export function raceLabel(m: Pick<RaceMeta, 'year' | 'office_label'>): string {
  return `${m.year} ${m.office_label}`;
}

/**
 * Default pair of races to open for a state: B is the 2026 U.S. Senate race, else Governor, else the
 * first race; A is the previous presidential race if there is one, else the other of Senate and
 * Governor, else the next race in picker order. Race ids only; never candidate names.
 */
export function defaultPair(races: readonly RaceMeta[]): { a: string; b: string } | null {
  const sorted = sortRaces(races);
  const first = sorted[0];
  if (first === undefined) return null;
  const latest = first.year;
  const pick = (office: string, year: number) =>
    sorted.find((r) => r.office === office && r.year === year && r.seat === null);
  const senate = pick('us-senate', latest);
  const governor = pick('governor', latest);
  const b = senate ?? governor ?? first;
  const a =
    sorted.find((r) => r.office === 'president' && r.year < b.year) ??
    (b === senate ? governor : b === governor ? senate : undefined) ??
    sorted.find((r) => r.year === b.year && r.race_id !== b.race_id) ??
    b;
  return { a: a.race_id, b: b.race_id };
}
