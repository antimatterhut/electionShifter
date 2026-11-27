import { download, writeSnapshot } from '../lib/snapshot.ts';
import { PUSHBUILD_PINNED_SHA, PUSHBUILD_REPO } from './pushbuild.ts';

export const CENSUS_SLDL_SOURCE_ID = 'census-sldl';
export const CENSUS_SLDL_FILE = 'cb_2024_02_sldl_500k.zip';
export const CENSUS_SLDL_URL = `https://www2.census.gov/geo/tiger/GENZ2024/shp/${CENSUS_SLDL_FILE}`;

/** Alaska state House (lower chamber) districts, vintage 2024: the geometry of Alaska's map units. */
export async function fetchCensusSldl(rawRoot: string, today: string): Promise<string> {
  return writeSnapshot(
    rawRoot,
    {
      source_id: CENSUS_SLDL_SOURCE_ID,
      snapshot: today,
      upstream_commit: null,
      license: 'Public domain (U.S. Census Bureau work); not confirmed in writing',
      notes: 'Cartographic boundary state legislative district (lower chamber) file for Alaska, 1:500,000, vintage 2024.',
    },
    [{ name: CENSUS_SLDL_FILE, url: CENSUS_SLDL_URL, data: await download(CENSUS_SLDL_URL) }],
  );
}

const DOE = 'https://www.elections.alaska.gov';

/** The two files kept per year: results by precinct (race data) and the statewide summary report (check totals). */
export const AK_DOE_FILES: Record<'2024' | '2026', { name: string; url: string }[]> = {
  '2024': [
    { name: 'ENRbyPrecinct.csv', url: `${DOE}/results/24GENR/ENRbyPrecinct.csv` },
    { name: 'ElectionSummaryReport.pdf', url: `${DOE}/results/24GENR/ElectionSummaryReport.pdf` },
  ],
  '2026': [
    { name: 'GA_ENR_Precinct_State_of_Alaska.csv', url: `${DOE}/enr/26GENR/results/GA_ENR_Precinct_State_of_Alaska.csv` },
    { name: 'ElectionSummaryReportRPT.pdf', url: `${DOE}/enr/26GENR/results/ElectionSummaryReportRPT.pdf` },
  ],
};

export function akDoeSourceId(year: '2024' | '2026'): string {
  return `ak-doe-${year}`;
}

export async function fetchAkDoe(rawRoot: string, today: string, year: '2024' | '2026'): Promise<string> {
  const files = [];
  for (const f of AK_DOE_FILES[year]) files.push({ ...f, data: await download(f.url) });
  return writeSnapshot(
    rawRoot,
    {
      source_id: akDoeSourceId(year),
      snapshot: today,
      upstream_commit: null,
      license: 'Official State of Alaska election results (public record); no license statement found',
      notes: `Alaska Division of Elections ${year} general election: results by precinct and the statewide summary report, both marked official by the Division. First-choice (first-round) votes.`,
    },
    files,
  );
}

export const PUSHBUILD_AK_SOURCE_ID = 'pushbuild-2026-ak';

/**
 * The feed's Alaska file at the same pinned commit as the other states. It is a partial count (results as of
 * November 6) and no race is built from it; tests use it to show what the feed's blank county rows are.
 */
export async function fetchPushbuildAk(rawRoot: string, today: string, sha = PUSHBUILD_PINNED_SHA): Promise<string> {
  const url = `https://raw.githubusercontent.com/${PUSHBUILD_REPO}/${sha}/data/ak.csv`;
  return writeSnapshot(
    rawRoot,
    {
      source_id: PUSHBUILD_AK_SOURCE_ID,
      snapshot: today,
      upstream_commit: sha,
      license: 'CC0 (per upstream repository)',
      notes: 'Alaska feed file, partial count as of 2026-11-06. Cross-check only: no race is built from it.',
    },
    [{ name: 'ak.csv', url, data: await download(url) }],
  );
}
