// Texas exactly as it was when the golden values were taken (MASTER_PLAN §4 and Phase 4; Phase 19 binds the golden
// tests to it). Races are built from the pinned raw snapshots with the pinned race_map rows in fixtures/pinned, so a
// later refresh or certification changes the published data without moving any golden value.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { loadCrosswalk } from '../pipeline/crosswalk.ts';
import { buildRace } from '../pipeline/normalize.ts';
import { pushbuildAdapter } from '../pipeline/sources/pushbuild.ts';
import { tlcAdapter } from '../pipeline/sources/tlc.ts';
import type { RaceFile, RaceMapRow } from '../pipeline/types.ts';

export const PINNED_SNAPSHOTS: Record<string, string> = { 'pushbuild-2026': '2026-11-09', 'tlc-2024': '2026-11-09b' };

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

export const pinnedRows = parse(read('tests/fixtures/pinned/race_map.csv'), { columns: true, skip_empty_lines: true }) as RaceMapRow[];

let crosswalk: ReturnType<typeof loadCrosswalk> | undefined;
const built = new Map<string, RaceFile>();

export function pinnedRace(raceId: string): RaceFile {
  let race = built.get(raceId);
  if (race === undefined) {
    const m = pinnedRows.find((r) => r.race_id === raceId);
    if (m === undefined) throw new Error(`No pinned race ${raceId}`);
    crosswalk ??= loadCrosswalk(root, read('data/crosswalk/units.csv'));
    const text = read(`data/raw/${m.source_id}/${PINNED_SNAPSHOTS[m.source_id]}/${m.source_file}`);
    const res = m.source_id === 'tlc-2024' ? tlcAdapter(text, m, crosswalk) : pushbuildAdapter(text, [m], crosswalk);
    race = buildRace(m.race_id, crosswalk.stateUnits('TX'), res.rows);
    built.set(raceId, race);
  }
  return race;
}

/**
 * The manifest entry of a pinned race. It reads no results, so a browser test builds only the races its page asks for.
 * All 27 pinned races cover the 254 counties and have both parties (checked in tests/data/refresh.test.ts).
 */
export function pinnedMeta(m: RaceMapRow) {
  return {
    race_id: m.race_id,
    year: Number(m.year),
    election_date: m.election_date,
    state_po: m.state_po,
    office: m.office,
    office_label: m.office_label,
    seat: m.seat === '' ? null : m.seat,
    stage: m.stage,
    status: m.status,
    as_of: m.as_of,
    source_ids: [m.source_id],
    source_label: m.source_label,
    file: `races/${m.year}/TX/${m.race_id}.json`,
    unit_count: 254,
    has_dem: true,
    has_rep: true,
    method_note: m.method_note === '' ? null : m.method_note,
    validation: { tier1: m.source_id === 'pushbuild-2026' ? 'pass' : 'na', tier2: m.status === 'certified' ? 'pass' : 'pending', max_diff_pct: 0 },
  };
}
