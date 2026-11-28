// National view rules (MASTER_PLAN §7): which race each state shows, why a state shows none, and the
// national totals that exist only in President mode. Pure; no DOM. Everything comes from the manifest.
import { aggregateUnits } from './aggregate.ts';
import { stateName } from './states.ts';
import type { RaceFile, RaceMeta } from './types.ts';

export type NationalMode = 'president' | 'mosaic';
/** Which office the mosaic tries first in each state. */
export type Prefer = 'senate' | 'governor';

export const MOSAIC_LABEL = 'Mosaic: different races in different states. Not one national contest.';

export interface CoverageNote {
  year: number;
  state_po: string;
  office: string;
  state: string;
  note: string;
}

export interface StatePick {
  state: string;
  /** null: the state shows no data. */
  race: RaceMeta | null;
  /** Why there is no race; null when there is one. */
  reason: string | null;
}

const SENATE = 'us-senate';
const GOVERNOR = 'governor';

/** Year of the latest presidential race in the manifest. */
export function presidentYear(races: readonly RaceMeta[]): number | null {
  const years = races.filter((r) => r.office === 'president').map((r) => r.year);
  return years.length === 0 ? null : Math.max(...years);
}

/** Latest year in the manifest that is not a presidential election year. */
export function midtermYear(races: readonly RaceMeta[]): number | null {
  const years = races.map((r) => r.year).filter((y) => y % 4 !== 0);
  return years.length === 0 ? null : Math.max(...years);
}

/** The general-election race for an office: the regular seat if there is one, else a special one. */
function raceFor(stateRaces: readonly RaceMeta[], year: number, office: string): RaceMeta | null {
  const found = stateRaces
    .filter((r) => r.year === year && r.office === office && r.stage === 'gen')
    .sort((a, b) => Number(a.seat !== null) - Number(b.seat !== null) || (a.race_id < b.race_id ? -1 : 1));
  return found[0] ?? null;
}

/**
 * The race one state shows in the mosaic: U.S. Senate, else Governor, else none. `prefer: 'governor'`
 * swaps the first two.
 */
export function mosaicRace(stateRaces: readonly RaceMeta[], year: number, prefer: Prefer): RaceMeta | null {
  const order = prefer === 'governor' ? [GOVERNOR, SENATE] : [SENATE, GOVERNOR];
  for (const office of order) {
    const r = raceFor(stateRaces, year, office);
    if (r !== null) return r;
  }
  return null;
}

function noRaceReason(
  coverage: readonly CoverageNote[],
  state: string,
  year: number,
  offices: readonly string[],
  base: string,
): string {
  const notes = coverage
    .filter((c) => c.year === year && c.state_po === state && c.state !== 'ok' && (c.office === 'all' || offices.includes(c.office)))
    .map((c) => c.note)
    .filter((n) => n !== '');
  return [base, ...new Set(notes)].join(' ');
}

/** One entry per state, in alphabetical order of state names. */
export function selectRaces(
  mode: NationalMode,
  races: readonly RaceMeta[],
  states: readonly string[],
  coverage: readonly CoverageNote[],
  prefer: Prefer,
): StatePick[] {
  const year = mode === 'president' ? presidentYear(races) : midtermYear(races);
  return [...states]
    .sort((x, y) => (stateName(x) < stateName(y) ? -1 : 1))
    .map((state) => {
      const own = races.filter((r) => r.state_po === state);
      if (year === null) return { state, race: null, reason: 'No race of this kind on this site.' };
      const race = mode === 'president' ? raceFor(own, year, 'president') : mosaicRace(own, year, prefer);
      if (race !== null) return { state, race, reason: null };
      const reason =
        mode === 'president'
          ? noRaceReason(coverage, state, year, ['president'], `No ${year} President result for ${stateName(state)} on this site.`)
          : noRaceReason(coverage, state, year, [SENATE, GOVERNOR], `No ${year} U.S. Senate or Governor race for ${stateName(state)} on this site.`);
      return { state, race: null, reason };
    });
}

/** "Which race each state shows": one line per office, then the states with no data. */
export function raceLines(picks: readonly StatePick[]): { label: string; states: string[] }[] {
  const by = new Map<string, string[]>();
  const none: string[] = [];
  for (const p of picks) {
    if (p.race === null) none.push(p.state);
    else {
      const k = p.race.office_label;
      by.set(k, [...(by.get(k) ?? []), p.state]);
    }
  }
  const rank = (k: string) => (k.startsWith('U.S. Senate') ? 0 : k.startsWith('Governor') ? 1 : 2);
  const lines = [...by.keys()]
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
    .map((k) => ({ label: k, states: by.get(k)!.sort() }));
  if (none.length > 0) lines.push({ label: 'No data', states: none.sort() });
  return lines;
}

/** Sources grouped by wording, status and date, each with the states they cover. */
export function sourceLines(picks: readonly StatePick[]): string[] {
  const by = new Map<string, string[]>();
  for (const p of picks) {
    const m = p.race;
    if (m === null) continue;
    const k = `${m.source_label} (${m.status}, as of ${m.as_of})`;
    by.set(k, [...(by.get(k) ?? []), p.state]);
  }
  return [...by.entries()]
    .map(([k, states]) => ({ k, states: states.sort() }))
    .sort((a, b) => (a.states[0]! < b.states[0]! ? -1 : 1))
    .map((x) => `${x.states.join(', ')}: ${x.k}.`);
}

/** Method notes, identical wording shared by several states written once. */
export function noteLines(picks: readonly StatePick[]): string[] {
  const by = new Map<string, string[]>();
  for (const p of picks) {
    const note = p.race?.method_note;
    if (!note) continue;
    by.set(note, [...(by.get(note) ?? []), p.state]);
  }
  return [...by.entries()]
    .map(([note, states]) => ({ note, states: states.sort() }))
    .sort((a, b) => (a.states[0]! < b.states[0]! ? -1 : 1))
    .map((x) => `${x.states.join(', ')}: ${x.note}`);
}

/**
 * The picks whose method note must travel with a picture of the map: a margin that counts a candidate
 * on a side by the site owner's choice, and first-round (ranked-choice) counts.
 */
export function mustDisclose(picks: readonly StatePick[], files: ReadonlyMap<string, RaceFile>): StatePick[] {
  return picks.filter((p) => {
    if (p.race === null || !p.race.method_note) return false;
    const aligned = files.get(p.state)?.candidates.some((c) => c.aligned !== null) ?? false;
    return aligned || /first[- ](round|choice)/i.test(p.race.method_note);
  });
}

/** Unofficial if any shown race is; the date is the latest among the unofficial ones. */
export function nationalStatus(picks: readonly StatePick[]): { unofficial: boolean; asOf: string; count: number; total: number } {
  const shown = picks.flatMap((p) => (p.race === null ? [] : [p.race]));
  const un = shown.filter((m) => m.status === 'unofficial');
  return { unofficial: un.length > 0, asOf: un.map((m) => m.as_of).sort().pop() ?? '', count: un.length, total: shown.length };
}

export interface NationalTotals {
  d: number;
  r: number;
  t: number;
  /** States included in the sum. */
  states: string[];
  /** States left out, in the order of the picks. */
  excluded: string[];
}

/**
 * National sums of votes over every state with a result, including votes tied to no map unit. Only
 * President mode is one national contest; the mosaic never has a national aggregate, so it returns null.
 */
export function nationalTotals(
  mode: NationalMode,
  picks: readonly StatePick[],
  files: ReadonlyMap<string, RaceFile>,
): NationalTotals | null {
  if (mode !== 'president') return null;
  const states: string[] = [];
  const excluded: string[] = [];
  let d = 0;
  let r = 0;
  let t = 0;
  for (const p of picks) {
    const file = p.race === null ? undefined : files.get(p.state);
    const totals = file === undefined ? null : aggregateUnits(file, file.units).totals;
    if (totals === null) {
      excluded.push(p.state);
      continue;
    }
    states.push(p.state);
    d += totals.d;
    r += totals.r;
    t += totals.t;
  }
  return states.length === 0 ? null : { d, r, t, states, excluded };
}
