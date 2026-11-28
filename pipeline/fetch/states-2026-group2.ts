/**
 * Phase 17: 2026 general results from each state's own election office (DC: its Board of Elections).
 * Only public endpoints are used, with the default request headers. A site that refuses a scripted request
 * (refusal page, browser challenge, cookie loop) is not worked around; that state stays pending.
 */
import { download, type FetchedFile } from '../lib/snapshot.ts';
import { get, json, post, type StateSource } from './state-download.ts';

export const HI_DETAIL = 'media.txt';
export const HI_SUMMARY = 'summary.txt';
/** Official county summary reports, kept to check the precinct-to-county rows. */
export const HI_COUNTY_REPORTS = ['coh.pdf', 'com.pdf', 'cok.pdf', 'cch.pdf'];
export const KY_STATEWIDE = 'statewide.html';
/** Kentucky contest number of the statewide race on the results site. */
export const KY_CONTESTS = [1];
/** One county's official recap, which prints each candidate's party; the results pages give only a party number. */
export const KY_RECAP = 'recap-Adair.pdf';
/** File name -> contest number in the Secretary of the Commonwealth's election database. */
export const MA_CONTESTS: Record<string, number> = {
  governor: 173526, 'us-senate': 173531, 'attorney-general': 173520, 'secretary-of-the-commonwealth': 173530, treasurer: 173533, auditor: 173521,
};
export const ND_ELECTION = 'election.json';
export const ND_CONTESTS = 'contests.json';
export const ND_RESULTS = 'state.json';
/** The New Hampshire county summary and county-by-town spreadsheets of the two statewide offices. */
const NH_LINK = /href="[^"]*\/(2026-ge-(?:governor|us-senator)-[a-z]+\.xlsx)"/g;
export const WV_DETAIL = 'detailxml.zip';
export const WV_SUMMARY = 'summary.zip';
export const WY_ZIP = '2026_Wyoming_General_Results.zip';
export const DC_TOTALS = 'results.xml';

export const GROUP2_SOURCES: Record<string, StateSource> = {
  'dc-boe-2026': {
    notes: 'District of Columbia Board of Elections, 2026 general, "Pre-certified Results": every precinct (CSV) and the citywide totals (XML), with the report description. Ranked-choice contests are reported by first choice.',
    files: async () => {
      const info = await get('election.json', 'https://electionresults.dcboe.org/electionResults/getElectionInfo/2026-General-Election');
      const links = json<{ CsvLink: string; XmlLink: string }>(info.data);
      return [info, await get('results.csv', links.CsvLink), await get(DC_TOTALS, links.XmlLink)];
    },
  },
  'hi-oe-2026': {
    notes: 'Hawaii Office of Elections, 2026 general, final reports: precinct detail and statewide summary text files, and the four county summary reports (kept as a check).',
    files: async () => {
      const base = 'https://elections.hawaii.gov/wp-content/results/2026%20General';
      const out: FetchedFile[] = [];
      for (const f of [HI_DETAIL, HI_SUMMARY, ...HI_COUNTY_REPORTS]) out.push(await get(f, `${base}/${f}`));
      return out;
    },
  },
  'ky-sbe-2026': {
    notes: 'Kentucky State Board of Elections results site, 2026 general (marked unofficial): the statewide page and the county breakdown of the U.S. Senate contest (the page\'s own "County Results" request), plus one official county recap, which prints each candidate\'s party.',
    files: async () => {
      const base = 'https://vrsws.sos.ky.gov/liveresults';
      const out = [await get(KY_STATEWIDE, `${base}/Statewide`)];
      for (const n of KY_CONTESTS) {
        const url = `${base}/ViewContestByCounty`;
        const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ contest: String(n) }) });
        if (!res.ok) throw new Error(`POST ${url} contest ${n} -> HTTP ${res.status}`);
        out.push({ name: `county-${n}.html`, url, data: new Uint8Array(await res.arrayBuffer()) });
      }
      out.push(await get(KY_RECAP, 'https://elect.ky.gov/results/2020-2029/2026ElectionReports/GeneralRecaps/Adair.pdf'));
      return out;
    },
  },
  'ma-sos-2026': {
    notes: "Secretary of the Commonwealth of Massachusetts election database (PD43+), 2026 general: each statewide contest by city and town (CSV download), and the county pages of the Governor contest, which list each county's towns.",
    files: async () => {
      const base = 'https://electionstats.state.ma.us/elections';
      const out: FetchedFile[] = [];
      for (const [name, n] of Object.entries(MA_CONTESTS)) out.push(await get(`${name}.csv`, `${base}/download/${n}/precincts_include:0/`));
      const contest = new TextDecoder().decode(await download(`${base}/view/${MA_CONTESTS.governor}/`));
      const counties = [...new Set([...contest.matchAll(/filter_by_county:([A-Za-z]+)"/g)].map((x) => x[1]!))].sort();
      if (counties.length !== 14) throw new Error(`Expected 14 Massachusetts county pages, found ${counties.length}`);
      for (const c of counties) out.push(await get(`county-${c}.html`, `${base}/view/${MA_CONTESTS.governor}/filter_by_county:${c}`));
      return out;
    },
  },
  'mt-sos-2026': {
    notes: 'Montana Secretary of State results site, 2026 general (the file calls itself unofficial): statewide contests by county (spreadsheet export).',
    files: async () => [await post('statewide-by-county.xlsx', 'https://electionresults.mt.gov/ResultsExport.aspx', 'ctl00$MainContent$Statewide')],
  },
  'nd-sos-2026': {
    notes: 'North Dakota Secretary of State election results service (the data behind resultsnd.sos.nd.gov), 2026 general, marked official: election description, contest and candidate list, and the state contest results by county.',
    files: async () => {
      const base = 'https://api.resultsnd.sos.nd.gov';
      const list = json<{ electionID: string; electionDate: string }[]>(await download(`${base}/Election/GetElectionList?cid=north-dakota`));
      const hit = list.filter((e) => e.electionDate.startsWith('2026-11-03'));
      if (hit.length !== 1) throw new Error(`Expected one 2026 North Dakota general election, found ${hit.length}`);
      const q = `cId=north-dakota&electionID=${hit[0]!.electionID}`;
      return [
        await get(ND_ELECTION, `${base}/Election/GetElectionInfo?${q}`),
        await get(ND_CONTESTS, `${base}/Contest/GetContestSearchList?cid=north-dakota&electionID=${hit[0]!.electionID}`),
        await get(ND_RESULTS, `${base}/Contest/GetContestResults?${q}&contestType=SW`),
      ];
    },
  },
  'nh-sos-2026': {
    notes: 'New Hampshire Secretary of State, 2026 general: the county summary spreadsheet for Governor and U.S. Senator, and each county by town (kept as a check).',
    files: async () => {
      const base = 'https://www.sos.nh.gov/sites/g/files/ehbemt561/files/media/media_document';
      const page = new TextDecoder().decode(await download('https://www.sos.nh.gov/2026-general-election-results'));
      const names = [...new Set([...page.matchAll(NH_LINK)].map((x) => x[1]!))].sort();
      // A summary and ten counties for each of two offices.
      if (names.length !== 22) throw new Error(`Expected 22 New Hampshire spreadsheets, found ${names.length}`);
      const out: FetchedFile[] = [];
      for (const f of names) out.push(await get(f, `${base}/${f}`));
      return out;
    },
  },
  'or-sos-2026': {
    notes: 'Oregon Secretary of State results site, 2026 general (marked unofficial): the statewide and Governor contests by county (spreadsheet exports) and their totals with party (CSV exports).',
    files: async () => {
      const page = 'https://results.oregonvotes.gov/ResultsExport.aspx';
      const out: FetchedFile[] = [];
      for (const [name, target] of [['statewide', 'Statewide'], ['governor', 'Governor']] as const) {
        out.push(await post(`${name}.xlsx`, page, `ctl00$MainContent$${target}`, { 'ctl00$MainContent$rblTypes': '2' }));
        out.push(await post(`${name}.csv`, page, `ctl00$MainContent$${target}`, { 'ctl00$MainContent$rblTypes': '1' }, 'ContestID,'));
      }
      return out;
    },
  },
  'wv-sos-2026': {
    notes: "West Virginia results reporting service linked from the Secretary of State's website (sos.wv.gov/elections), 2026 general: county detail (XML) and summary (CSV) reports.",
    files: async () => {
      const base = 'https://results.enr.clarityelections.com/WV/127496';
      const version = new TextDecoder().decode(await download(`${base}/current_ver.txt`)).trim();
      if (!/^\d+$/.test(version)) throw new Error(`Unexpected West Virginia report version "${version.slice(0, 40)}"`);
      return [await get(WV_DETAIL, `${base}/${version}/reports/detailxml.zip`), await get(WV_SUMMARY, `${base}/${version}/reports/summary.zip`)];
    },
  },
  'wy-sos-2026': {
    notes: 'Wyoming Secretary of State, 2026 general: the official results spreadsheets (zip), including the statewide candidate summary by county.',
    files: async () => [await get(WY_ZIP, `https://sos.wyo.gov/Elections/Docs/2026/Results/General/${WY_ZIP}`)],
  },
};
