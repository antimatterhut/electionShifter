import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256, type SourceJson } from '../lib/hash.ts';
import { writeSnapshot, download } from '../lib/snapshot.ts';

export const MEDSL_SOURCE_ID = 'medsl-2024';
export const MEDSL_REPO = 'MEDSL/2024-elections-official';
export const MEDSL_PINNED_SHA = 'df531089c78e6d0098db1a6bfb3849a066a06995';
/** State totals are the Tier 2 reference; the Senate county file is race data (Phase 12). */
export const MEDSL_FILES = ['2024-president-state.csv', '2024-senate-state.csv', '2024-senate-county.csv'];

export async function fetchMedsl(rawRoot: string, today: string, sha = MEDSL_PINNED_SHA): Promise<string> {
  const files = [];
  for (const name of MEDSL_FILES) {
    const url = `https://raw.githubusercontent.com/${MEDSL_REPO}/${sha}/${name}`;
    files.push({ name, url, data: await download(url) });
  }
  return writeSnapshot(
    rawRoot,
    {
      source_id: MEDSL_SOURCE_ID,
      snapshot: today,
      upstream_commit: sha,
      license: 'Repository has no license file. Used with citation (MASTER_PLAN §9 item 6); owner to ask MEDSL if redistribution is a concern.',
      notes: 'MEDSL 2024 President and U.S. Senate: state totals (independent Tier 2 reference) and the Senate county file (race data).',
    },
    files,
  );
}

/** MEDSL county presidential returns 2000-2024, Harvard Dataverse. Dataverse requires a browser download. */
export const MEDSL_COUNTYPRES_SOURCE_ID = 'medsl-countypres';
export const MEDSL_COUNTYPRES_FILE = 'countypres_2000-2024.tab';
export const MEDSL_COUNTYPRES_CODEBOOK = 'County Presidential Returns 2000-2024.md';
export const MEDSL_COUNTYPRES_DOI = 'https://doi.org/10.7910/DVN/VOQCHQ';

/**
 * Copy the two files the owner downloaded by hand into a new raw snapshot with `method: manual`.
 * The inbox stays untouched. The data file keeps its original name; the codebook is stored as codebook.md.
 */
export function ingestMedslCounty(rawRoot: string, snapshot: string, inboxDir: string): string {
  const dir = join(rawRoot, MEDSL_COUNTYPRES_SOURCE_ID, snapshot);
  if (existsSync(dir)) throw new Error(`Snapshot ${dir} already exists. Raw snapshots are immutable; use a new date.`);
  const parts = [
    { from: MEDSL_COUNTYPRES_FILE, to: MEDSL_COUNTYPRES_FILE },
    { from: MEDSL_COUNTYPRES_CODEBOOK, to: 'codebook.md' },
  ];
  for (const p of parts) {
    if (!existsSync(join(inboxDir, p.from))) throw new Error(`Missing ${p.from} in ${inboxDir}. Download it from ${MEDSL_COUNTYPRES_DOI}.`);
  }
  mkdirSync(dir, { recursive: true });
  for (const p of parts) copyFileSync(join(inboxDir, p.from), join(dir, p.to));
  const source: SourceJson = {
    source_id: MEDSL_COUNTYPRES_SOURCE_ID,
    snapshot,
    retrieved_at: new Date().toISOString(),
    method: 'manual',
    urls: [MEDSL_COUNTYPRES_DOI],
    upstream_commit: null,
    license: 'CC0 (MEDSL Dataverse dataset, verified in MASTER_PLAN §6)',
    files: parts.map((p) => {
      const data = readFileSync(join(dir, p.to));
      return { path: p.to, sha256: sha256(data), bytes: data.length };
    }),
    notes:
      'MEDSL county presidential returns 2000-2024 (Dataverse v20, rows version 20260225). Downloaded by the owner in a browser because the Dataverse API requires a guestbook response, then copied from data/inbox/. Only year 2024 is used.',
  };
  writeFileSync(join(dir, 'SOURCE.json'), JSON.stringify(source, null, 2) + '\n');
  return dir;
}

/** tonmcg county results: cross-check only (its README says it is not authoritative; 2024 is scraped). */
export const TONMCG_SOURCE_ID = 'tonmcg-2024';
export const TONMCG_REPO = 'tonmcg/US_County_Level_Election_Results_08-24';
export const TONMCG_PINNED_SHA = '39178fd297e52dc8d92808cf5008ce0c1d8d1a52';
export const TONMCG_FILE = '2024_US_County_Level_Presidential_Results.csv';

export async function fetchTonmcg(rawRoot: string, today: string, sha = TONMCG_PINNED_SHA): Promise<string> {
  const url = `https://raw.githubusercontent.com/${TONMCG_REPO}/${sha}/${TONMCG_FILE}`;
  return writeSnapshot(
    rawRoot,
    {
      source_id: TONMCG_SOURCE_ID,
      snapshot: today,
      upstream_commit: sha,
      license: 'MIT (verified in MASTER_PLAN §6)',
      notes: 'tonmcg 2024 county presidential results (scraped, not authoritative). Cross-check only; never used as race data or as a Tier 2 reference.',
    },
    [{ name: TONMCG_FILE, url, data: await download(url) }],
  );
}
