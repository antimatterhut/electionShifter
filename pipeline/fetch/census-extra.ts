/** Census files used only by the swing-map series (plantwo.md): detailed county boundaries and metro areas. */
import { download, writeSnapshot } from '../lib/snapshot.ts';

export const CENSUS_500K_SOURCE_ID = 'census-cb-500k';
export const CENSUS_500K_FILE = 'cb_2025_us_county_500k.zip';
export const CENSUS_500K_URL = `https://www2.census.gov/geo/tiger/GENZ2025/shp/${CENSUS_500K_FILE}`;

export const OMB_SOURCE_ID = 'omb-delineation-2023';
export const OMB_FILE = 'list1_2023.xlsx';
export const OMB_URL = `https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/${OMB_FILE}`;

const LICENSE = 'Public domain (U.S. government work); not confirmed in writing';

export async function fetchCensus500k(rawRoot: string, today: string): Promise<string> {
  return writeSnapshot(
    rawRoot,
    {
      source_id: CENSUS_500K_SOURCE_ID,
      snapshot: today,
      upstream_commit: null,
      license: LICENSE,
      notes: 'Cartographic boundary county file, 1:500,000, vintage 2025. Used only for the swing-map series; the web app keeps the 1:5,000,000 file.',
    },
    [{ name: CENSUS_500K_FILE, url: CENSUS_500K_URL, data: await download(CENSUS_500K_URL) }],
  );
}

export async function fetchOmb(rawRoot: string, today: string): Promise<string> {
  return writeSnapshot(
    rawRoot,
    {
      source_id: OMB_SOURCE_ID,
      snapshot: today,
      upstream_commit: null,
      license: LICENSE,
      notes: 'Core based statistical areas and their counties, OMB delineation of July 2023, as published by the U.S. Census Bureau.',
    },
    [{ name: OMB_FILE, url: OMB_URL, data: await download(OMB_URL) }],
  );
}
