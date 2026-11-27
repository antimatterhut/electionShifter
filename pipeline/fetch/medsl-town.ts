import { gzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { sha256 } from '../lib/hash.ts';
import { readZip } from '../lib/zip.ts';
import { download, writeSnapshot, type FetchedFile } from '../lib/snapshot.ts';
import { MEDSL_PINNED_SHA, MEDSL_REPO } from './medsl.ts';

export const MEDSL_TOWN_SOURCE_ID = 'medsl-2024-town';
/** States rolled up from MEDSL's town-level precinct files (Phase 14): CT to planning regions, RI to counties plus `44999`. */
export const MEDSL_TOWN_STATES = ['CT', 'RI'];
export const TOWN_OFFICES = new Set(['US PRESIDENT', 'US SENATE']);

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The general-election President and U.S. Senate rows of one precinct file, with every original column, in file order. */
export function extractTownRows(csvText: string): { csv: string; rows: number } {
  const src = parse(csvText, { columns: true, skip_empty_lines: true, relax_quotes: true, bom: true }) as Record<string, string>[];
  if (src.length === 0) throw new Error('Empty precinct file');
  const cols = Object.keys(src[0]!);
  const keep = src.filter((r) => r.stage === 'GEN' && TOWN_OFFICES.has(r.office!.trim().toUpperCase()));
  return { csv: [cols.join(','), ...keep.map((r) => cols.map((c) => csvCell(r[c] ?? '')).join(','))].join('\n') + '\n', rows: keep.length };
}

/**
 * MEDSL 2024 precinct files for Connecticut and Rhode Island, which report by town. The raw snapshot keeps only the
 * President and U.S. Senate general-election rows (a row subset with every original column, gzip). SOURCE.json notes
 * hold the sha256 of each upstream zip, so the subset can be re-derived and checked.
 */
export async function fetchMedslTown(rawRoot: string, today: string, sha = MEDSL_PINNED_SHA, states: string[] = MEDSL_TOWN_STATES): Promise<string> {
  const files: FetchedFile[] = [];
  const zips: Record<string, { sha256: string; bytes: number; rows: number }> = {};
  for (const st of states) {
    const url = `https://raw.githubusercontent.com/${MEDSL_REPO}/${sha}/individual_states/${st.toLowerCase()}24.zip`;
    const zip = await download(url);
    const entries = readZip(zip).filter((e) => e.name.toLowerCase().endsWith('.csv') && !e.name.startsWith('__MACOSX'));
    if (entries.length !== 1) throw new Error(`${url}: expected exactly one csv, found ${entries.length}`);
    const ex = extractTownRows(entries[0]!.data.toString('utf8'));
    zips[st] = { sha256: sha256(zip), bytes: zip.length, rows: ex.rows };
    files.push({ name: `${st.toLowerCase()}.csv.gz`, url, data: gzipSync(Buffer.from(ex.csv, 'utf8'), { level: 9 }) });
  }
  return writeSnapshot(
    rawRoot,
    {
      source_id: MEDSL_TOWN_SOURCE_ID,
      snapshot: today,
      upstream_commit: sha,
      license: 'Repository has no license file. Used with citation (MASTER_PLAN §9 item 6, resolved by the owner); owner to ask MEDSL if redistribution is a concern.',
      notes: `MEDSL 2024 precinct results (town level) for ${states.join(', ')}: President and U.S. Senate, general election only. Each file is a row subset of the state's upstream csv, gzip-compressed. Upstream zips: ${JSON.stringify(zips)}`,
    },
    files,
  );
}
