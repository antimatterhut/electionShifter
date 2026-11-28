import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { sha256 } from '../lib/hash.ts';
import { readZip } from '../lib/zip.ts';
import { download, writeSnapshot, type FetchedFile } from '../lib/snapshot.ts';
import { STATE_POS } from '../geo.ts';
import { MEDSL_PINNED_SHA, MEDSL_REPO } from './medsl.ts';
import { extractStatewideRows, PRECINCT_SKIP_STATES, STATEWIDE_OFFICES } from '../sources/medsl-precinct.ts';
import type { RaceMapRow } from '../types.ts';

export const MEDSL_PRECINCT_SOURCE_ID = 'medsl-2024-precinct';

/**
 * MEDSL 2024 precinct files (`individual_states/{st}24.zip`, pinned commit). The zips total about 120 MB
 * and unpack to far more, so the raw snapshot keeps, per state, only the rows of the statewide offices in
 * scope (general election), with every original column, in file order, gzip-compressed. SOURCE.json notes
 * hold the sha256 of each upstream zip so the subset can be re-derived and checked.
 */
export async function fetchMedslPrecinct(rawRoot: string, today: string, sha = MEDSL_PINNED_SHA, states: string[] = STATE_POS): Promise<string> {
  const files: FetchedFile[] = [];
  const zips: Record<string, { sha256: string; bytes: number; rows: number; offices: string[] }> = {};
  for (const st of states) {
    if (PRECINCT_SKIP_STATES.has(st)) continue;
    const url = `https://raw.githubusercontent.com/${MEDSL_REPO}/${sha}/individual_states/${st.toLowerCase()}24.zip`;
    const zip = await download(url);
    const csvEntries = readZip(zip).filter((e) => e.name.toLowerCase().endsWith('.csv') && !e.name.startsWith('__MACOSX'));
    if (csvEntries.length !== 1) throw new Error(`${url}: expected exactly one csv, found ${csvEntries.length}`);
    const ex = extractStatewideRows(csvEntries[0]!.data.toString('utf8'));
    zips[st] = { sha256: sha256(zip), bytes: zip.length, rows: ex.rows, offices: ex.offices };
    if (ex.rows === 0) continue; // no in-scope statewide office on this state's file: no raw file, recorded in the notes
    files.push({ name: `${st.toLowerCase()}.csv.gz`, url, data: gzipSync(Buffer.from(ex.csv, 'utf8'), { level: 9 }) });
  }
  return writeSnapshot(
    rawRoot,
    {
      source_id: MEDSL_PRECINCT_SOURCE_ID,
      snapshot: today,
      upstream_commit: sha,
      license: 'Repository has no license file. Used with citation (MASTER_PLAN §9 item 6, resolved by the owner); owner to ask MEDSL if redistribution is a concern.',
      notes: `MEDSL 2024 precinct results, statewide executive offices only (general election). Each file is a row subset of the state's upstream csv, gzip-compressed. Texas is skipped (Texas Legislative Council source). Upstream zips: ${JSON.stringify(zips)}`,
    },
    files,
  );
}

/** Date of the pinned MEDSL precinct files (the zip entries are dated 2026-04-28). Used as `as_of`. */
export const MEDSL_PRECINCT_AS_OF = '2026-04-28';

/**
 * One race_map.csv row per statewide office found in a raw precinct snapshot. Offices that two MEDSL
 * titles map to in one state (a clash) are an error, not a guess. All rows are `unofficial`: MEDSL
 * publishes no statewide total for these offices, so no independent (Tier 2) reference exists.
 */
export function precinctRaceMapRows(snapshotDir: string): RaceMapRow[] {
  const rows: RaceMapRow[] = [];
  const seen = new Map<string, string>();
  for (const f of readdirSync(snapshotDir).filter((n) => n.endsWith('.csv.gz')).sort()) {
    const state_po = f.slice(0, 2).toUpperCase();
    const text = gunzipSync(readFileSync(join(snapshotDir, f))).toString('utf8');
    const contests = new Set(
      (parse(text, { columns: true, skip_empty_lines: true, relax_quotes: true }) as Record<string, string>[]).map((r) => r.office!.trim().toUpperCase()),
    );
    for (const source_contest of [...contests].sort()) {
      const spec = STATEWIDE_OFFICES[source_contest];
      if (spec === undefined) throw new Error(`${f}: office "${source_contest}" is not in STATEWIDE_OFFICES`);
      const race_id = `2024-${state_po}-${spec.office}-gen`;
      const clash = seen.get(race_id);
      if (clash !== undefined) throw new Error(`${race_id}: both "${clash}" and "${source_contest}" map to it`);
      seen.set(race_id, source_contest);
      rows.push({
        source_id: MEDSL_PRECINCT_SOURCE_ID,
        source_file: f,
        source_contest,
        race_id,
        year: '2024',
        election_date: '2024-11-05',
        state_po,
        office: spec.office,
        office_label: spec.label,
        seat: '',
        stage: 'gen',
        status: 'unofficial',
        as_of: MEDSL_PRECINCT_AS_OF,
        source_label: 'MEDSL 2024 precinct results summed to counties (2024-elections-official)',
        method_note:
          'MEDSL precinct rows summed to counties; write-ins and scattering are shown as other votes. No independent statewide total is on file for this office, so it is not marked certified.',
        certified_source: '',
        certified_date: '',
      });
    }
  }
  return rows.sort((a, b) => (a.race_id < b.race_id ? -1 : 1));
}

const csvLine = (r: RaceMapRow): string =>
  Object.values(r)
    .map((v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v))
    .join(',');

/**
 * Replace the `medsl-2024-precinct` rows of race_map.csv with the rows for the latest raw snapshot. Every
 * other line of the file is kept byte for byte, and so is the line of a race a person has marked certified.
 */
export function writePrecinctRaceMap(mapPath: string, snapshotDir: string): number {
  const lines = readFileSync(mapPath, 'utf8')
    .split('\n')
    .filter((l) => l !== '');
  const mine = (l: string) => l.startsWith(`${MEDSL_PRECINCT_SOURCE_ID},`);
  const certified = new Map(
    (parse([lines[0], ...lines.filter(mine)].join('\n'), { columns: true }) as RaceMapRow[])
      .filter((r) => r.status === 'certified')
      .map((r) => [r.race_id, r]),
  );
  const rows = precinctRaceMapRows(snapshotDir);
  writeFileSync(mapPath, [...lines.filter((l) => !mine(l)), ...rows.map((r) => csvLine(certified.get(r.race_id) ?? r))].join('\n') + '\n');
  return rows.length;
}
