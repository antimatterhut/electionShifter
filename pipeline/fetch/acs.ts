/**
 * American Community Survey 5-year tables by county, from the Census API. The API needs a key (CENSUS_API_KEY).
 * The key is sent in the request only: it never appears in SOURCE.json, in a file or in an error message.
 */
import { parseAcs } from '../sources/acs.ts';
import { writeSnapshot, type FetchedFile } from '../lib/snapshot.ts';

export const ACS_SOURCE_ID = 'census-acs';
/** Total population at both ends of the series, and educational attainment for the latest survey. */
export const ACS_TABLES = [
  { year: 2012, table: 'B01003' },
  { year: 2024, table: 'B01003' },
  { year: 2024, table: 'B15003' },
];

export const acsFile = (year: number, table: string, stateFips: string) => `acs5-${year}-${table}-state${stateFips}.json`;
const acsUrl = (year: number, table: string, stateFips: string) =>
  `https://api.census.gov/data/${year}/acs/acs5?get=group(${table})&for=county:*&in=state:${stateFips}`;

export async function fetchAcs(
  rawRoot: string,
  today: string,
  stateFips: string,
  key: string | undefined,
  request: typeof fetch = fetch,
): Promise<string> {
  const secret = key?.trim();
  if (!secret) throw new Error('CENSUS_API_KEY is not set. Add it to .env (see .env.example).');
  if (!/^\d{2}$/.test(stateFips)) throw new Error(`State FIPS must be two digits, not "${stateFips}"`);
  const redact = (s: string) => s.split(secret).join('<key>');
  const files: FetchedFile[] = [];
  for (const { year, table } of ACS_TABLES) {
    const url = acsUrl(year, table, stateFips);
    let data: Uint8Array;
    try {
      const res = await request(`${url}&key=${encodeURIComponent(secret)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = new Uint8Array(await res.arrayBuffer());
      parseAcs(data, table); // the API answers a bad key with a web page, so require a readable table
    } catch (e) {
      throw new Error(`GET ${url} failed: ${redact((e as Error).message)}`);
    }
    if (new TextDecoder().decode(data).includes(secret)) throw new Error(`GET ${url}: the response repeats the key; not saved`);
    files.push({ name: acsFile(year, table, stateFips), url, data });
  }
  return writeSnapshot(
    rawRoot,
    {
      source_id: ACS_SOURCE_ID,
      snapshot: today,
      upstream_commit: null,
      license: 'Public domain (U.S. Census Bureau work); not confirmed in writing',
      notes: `American Community Survey 5-year estimates by county, state FIPS ${stateFips}: total population (2008-2012 and 2020-2024) and educational attainment (2020-2024). Addresses omit the API key.`,
    },
    files,
  );
}
