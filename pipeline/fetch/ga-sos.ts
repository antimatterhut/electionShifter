/**
 * Georgia Secretary of State results service (public JSON behind results.sos.ga.gov): the statewide page of each
 * general election in the series, and every county page of the elections whose county figures come from it.
 * Nothing is saved unless every page is marked official. Pages are stored gzip-compressed, otherwise unchanged.
 */
import { gzipSync } from 'node:zlib';
import { parseResultsPage } from '../sources/ga-sos.ts';
import { download, writeSnapshot, type FetchedFile } from '../lib/snapshot.ts';

export const GA_SOS_SOURCE_ID = 'ga-sos';
const API = 'https://results.sos.ga.gov/results/public/api/elections';
const STATEWIDE = 'Georgia';
export const GA_ELECTIONS = [
  { year: 2024, id: '2024NovGen', counties: false },
  { year: 2026, id: '11032026GeneralAndSpecialElection', counties: true },
];
const PARALLEL = 4;

export const statewideFile = (year: number) => `${year}-statewide.json.gz`;
export const countyFile = (year: number, slug: string) => `${year}-${slug}.json.gz`;

export async function fetchGaSos(rawRoot: string, today: string, get: (url: string) => Promise<Uint8Array> = download): Promise<string> {
  const files: FetchedFile[] = [];
  const page = async (name: string, url: string) => {
    const bytes = await get(url);
    const parsed = parseResultsPage(bytes);
    if (!parsed.official) throw new Error(`${url} is not marked official`);
    files.push({ name, url, data: gzipSync(bytes, { level: 9 }) });
    return parsed;
  };
  for (const e of GA_ELECTIONS) {
    const statewide = await page(statewideFile(e.year), `${API}/${STATEWIDE}/${e.id}/data`);
    if (!e.counties) continue;
    if (statewide.localities.length === 0) throw new Error(`The ${e.year} statewide page lists no counties`);
    const queue = [...statewide.localities].sort();
    const worker = async () => {
      for (let slug = queue.shift(); slug !== undefined; slug = queue.shift()) {
        // The slug comes from the server and becomes part of a file name.
        if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`Unexpected county address "${slug}"`);
        await page(countyFile(e.year, slug), `${API}/${slug}/${e.id}/data`);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  }
  files.sort((a, b) => (a.name < b.name ? -1 : 1));
  return writeSnapshot(
    rawRoot,
    {
      source_id: GA_SOS_SOURCE_ID,
      snapshot: today,
      upstream_commit: null,
      license: 'Official state election office publication (public record); no license statement found',
      notes:
        'Georgia Secretary of State results service: statewide pages of the 2024 and 2026 November general elections and every 2026 county page, each marked official when retrieved. Each file is the response body, gzip-compressed (hashes are of the compressed file).',
    },
    files,
  );
}
