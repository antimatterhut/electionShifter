/**
 * Phase 16: 2026 general results by county (Vermont: by town) from each state's own election office.
 * Only stable public endpoints are used. A site that refuses scripted requests is not worked around.
 * Phase 17's sources are in states-2026-group2.ts; `fetch-state` covers both.
 */
import { download, writeSnapshot, type FetchedFile } from '../lib/snapshot.ts';
import { get, post, type StateSource } from './state-download.ts';
import { GROUP2_SOURCES } from './states-2026-group2.ts';

const LICENSE = 'Official state election office publication (public record); no license statement found';

export const AL_ZIP = '2026GeneralElectionPrecinctResults.zip';
export const AL_EXPORT = 'ElectionNightExport.xlsx';
export const DE_FILE = 'Election_ByCountyWithWilmington_ID_GE2026.json';
export const VT_ELECTION_FILE = 'election.json';
export const VT_RESULTS_FILE = 'statewide.json';
export const NC_ZIP = 'results_pct_20261103.zip';
export const NC_STATEWIDE = 'results_0.txt';
/** California contest slugs in the Secretary of State's results API; one file per contest, every county plus statewide. */
export const CA_CONTESTS = [
  'governor', 'lieutenant-governor', 'secretary-of-state', 'controller', 'treasurer', 'attorney-general',
  'insurance-commissioner', 'superintendent-of-public-instruction',
];

const SD = 'https://electionresults.sd.gov';
const NE = 'https://electionresults.nebraska.gov';
const NM = 'https://electionresults.sos.nm.gov';
const SW_EXPORT = 'ctl00$NavLinks$lnkbtnSWExport';

export const STATE_SOURCES: Record<string, StateSource> = {
  ...GROUP2_SOURCES,
  'al-sos-2026': {
    notes:
      "Alabama Secretary of State, 2026 general: precinct-level results (one .xls per county, posted November 2026) and the election-night results export (last updated 2026-11-04, before provisional ballots), used only as the statewide check total.",
    files: async () => [
      await get(AL_ZIP, `https://www.sos.alabama.gov/sites/default/files/election-data/2026-11/${AL_ZIP}`),
      await post(AL_EXPORT, 'https://www2.alabamavotes.gov/electionNight/statewideResultsByContest.aspx?ecode=1001305', 'hlnkExportData'),
    ],
  },
  'ca-sos-2026': {
    notes: 'California Secretary of State results API, 2026 general: each statewide contest with every county and the statewide row. Semi-official; counting was still open when retrieved.',
    files: async () => {
      const out: FetchedFile[] = [];
      for (const c of CA_CONTESTS) out.push(await get(`${c}.json`, `https://api.sos.ca.gov/returns/${c}/county/all`));
      return out;
    },
  },
  'de-doe-2026': {
    notes: 'Delaware Department of Elections, 2026 general: results by county (marked "OFFICIAL RESULTS" by the Department), including its statewide column.',
    files: async () => [await get(DE_FILE, `https://elections.delaware.gov/results/enr/${DE_FILE}`)],
  },
  'nc-sbe-2026': {
    notes:
      'North Carolina State Board of Elections, 2026 general: the precinct results file (every contest, precinct and county) and the statewide file behind the results site (marked unofficial), used only as the statewide check total.',
    files: async () => [
      await get(NC_ZIP, `https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/2026_11_03/${NC_ZIP}`),
      await get(NC_STATEWIDE, `https://er.ncsbe.gov/enr/20261103/data/${NC_STATEWIDE}`),
    ],
  },
  'ne-sos-2026': {
    notes: 'Nebraska Secretary of State results site, 2026 general: statewide contests by county (spreadsheet export) and statewide totals (CSV export).',
    files: async () => [
      await post('statewide-by-county.xlsx', `${NE}/resultsSW.aspx?type=SW&map=CTY`, SW_EXPORT),
      await get('statewide-totals.csv', `${NE}/resultsCSV.aspx?text=All&type=SW&map=CTY`),
    ],
  },
  'nm-sos-2026': {
    notes: 'New Mexico Secretary of State results site, 2026 general: statewide and federal contests by county (spreadsheet exports) and totals (CSV export).',
    files: async () => [
      await post('statewide-by-county.xlsx', `${NM}/resultsSW.aspx?type=SW&map=CTY`, SW_EXPORT),
      await post('federal-by-county.xlsx', `${NM}/resultsSW.aspx?type=FED&map=CTY`, SW_EXPORT),
      await get('statewide-totals.csv', `${NM}/resultsCSV.aspx?text=All&type=SW&map=CTY`),
      await get('federal-totals.csv', `${NM}/resultsCSV.aspx?text=All&type=FED&map=CTY`),
    ],
  },
  'sd-sos-2026': {
    notes: 'South Dakota Secretary of State results site, 2026 general: statewide contests by county (spreadsheet export) and statewide totals (CSV export).',
    files: async () => [
      await post('statewide-by-county.xlsx', `${SD}/ResultsExport.aspx`, 'ctl00$MainContent$Statewide'),
      await get('statewide-totals.csv', `${SD}/resultsCSV.aspx?text=All&type=SWR&map=CTY`),
    ],
  },
  'vt-sos-2026': {
    notes: 'Vermont Secretary of State results site, 2026 general (marked official): statewide offices by town with the statewide row, and the election file that assigns each town to a county.',
    files: async () => {
      const base = 'https://static.electionresults.vermont.gov';
      const list = JSON.parse(new TextDecoder().decode(await download(`${base}/elections/elections.json`))) as {
        electionGuid: string; electionDate: string; isStateWideElection: boolean; isGeneralElection: boolean;
      }[];
      const hit = list.filter((e) => e.isStateWideElection && e.isGeneralElection && e.electionDate.startsWith('2026-11-03'));
      if (hit.length !== 1) throw new Error(`Expected one 2026 Vermont general election, found ${hit.length}`);
      const election = await get(VT_ELECTION_FILE, `${base}/elections/${hit[0]!.electionGuid}.json`);
      const path = (JSON.parse(new TextDecoder().decode(election.data)) as { stateWide: { path: string } }).stateWide.path;
      return [election, await get(VT_RESULTS_FILE, `${base}/${path.replace(/\\/g, '/')}`)];
    },
  },
};

export async function fetchState(rawRoot: string, today: string, sourceId: string): Promise<string> {
  const src = STATE_SOURCES[sourceId];
  if (src === undefined) throw new Error(`Unknown state source ${sourceId}; one of ${Object.keys(STATE_SOURCES).join(', ')}`);
  return writeSnapshot(rawRoot, { source_id: sourceId, snapshot: today, upstream_commit: null, license: LICENSE, notes: src.notes }, await src.files());
}
