/**
 * Loads a state's series from raw data: each election as a race file over the state's counties (the same shape the
 * web app uses), the official statewide totals it is checked against, national presidential totals, metro areas
 * and survey figures. Nothing here is rounded or turned into a percentage.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ACS_SOURCE_ID, acsFile } from '../fetch/acs.ts';
import { OMB_FILE, OMB_SOURCE_ID } from '../fetch/census-extra.ts';
import { FEC_FILES, FEC_SOURCE_ID } from '../fetch/fec.ts';
import { GA_SOS_SOURCE_ID, statewideFile } from '../fetch/ga-sos.ts';
import { MEDSL_COUNTYPRES_FILE, MEDSL_COUNTYPRES_SOURCE_ID } from '../fetch/medsl.ts';
import { loadCrosswalk, type Crosswalk } from '../crosswalk.ts';
import { verifySnapshot } from '../lib/hash.ts';
import { latestSnapshot } from '../lib/snapshot.ts';
import { buildRace, partyInfo } from '../normalize.ts';
import { parseAcs } from '../sources/acs.ts';
import { parseFecPresidential, type FecPresidential } from '../sources/fec.ts';
import { contestNamed, parseResultsPage } from '../sources/ga-sos.ts';
import { applyModeRule, medslCountyAdapter, medslCountyRows, parseCountOrNull } from '../sources/medsl-county.ts';
import { parseDelineation } from '../sources/omb.ts';
import { assertComplete } from '../validate.ts';
import type { RaceFile, RaceMapRow, Row } from '../types.ts';
import { readConfig, type ElectionConfig, type SeriesConfig } from './config.ts';

/** States whose county series needs work this tool does not do; it stops rather than draw a partial map. */
export const UNSUPPORTED: Record<string, string> = {
  AK: 'Alaska reports by state House district, and districts were redrawn within the series',
  CT: 'Connecticut results before 2024 use eight old counties that were replaced by planning regions',
  ME: 'Maine reports overseas votes that belong to no county',
  MO: 'Missouri reports Kansas City apart from its counties',
  RI: 'Rhode Island reports ballots that belong to no county',
};

/** How each county source is named on an image. */
export const SOURCE_NAMES: Record<ElectionConfig['source'] | 'fec', string> = {
  'medsl-countypres': 'MIT Election Data and Science Lab',
  'ga-sos': 'Georgia Secretary of State',
  fec: 'Federal Election Commission',
};

export interface PartyVotes {
  dem: number;
  rep: number;
  total: number;
}

export interface ElectionData {
  config: ElectionConfig;
  race: RaceFile;
  /** Statewide totals from the publication the county sums are checked against. */
  official: PartyVotes;
  /** National presidential totals: summed from the county file (every row), and as officially published. */
  national: { dataset: PartyVotes; official: PartyVotes } | null;
  /** Date of the county figures. */
  asOf: string;
}

export interface Region {
  id: string;
  label: string;
  counties: string[];
}

export interface SurveyRow {
  populationStart: number;
  populationEnd: number;
  adults: number;
  /** Adults 25 and over with a bachelor's degree or higher. */
  degreeHolders: number;
}

export interface Series {
  config: SeriesConfig;
  /** The state's counties, by FIPS. */
  counties: { fips: string; name: string }[];
  elections: ElectionData[];
  metros: Record<string, Region & { source: string }>;
  rings: Region[];
  survey: Map<string, SurveyRow> | null;
}

/** The latest snapshot of a source, after checking its files against SOURCE.json. */
function snapshot(rawRoot: string, sourceId: string): string {
  const dir = latestSnapshot(rawRoot, sourceId);
  const problems = verifySnapshot(dir);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return dir;
}

const raceId = (state: string, e: ElectionConfig) => `${e.year}-${state}-${e.office}-gen`;

function nationalFromCountyFile(tab: string, year: number): PartyVotes {
  const cells = new Map<string, { party: string; lines: { mode: string; votes: number | null }[] }>();
  for (const r of medslCountyRows(tab)) {
    if (r.year !== String(year)) continue;
    const key = [r.state_po, r.county_fips, r.county_name, r.candidate, r.party].join('|');
    const cell = cells.get(key) ?? { party: r.party!.trim().toUpperCase(), lines: [] };
    cell.lines.push({ mode: r.mode!, votes: parseCountOrNull(r.candidatevotes!, `national ${year}`) });
    cells.set(key, cell);
  }
  const out = { dem: 0, rep: 0, total: 0 };
  for (const c of cells.values()) {
    // Turnout and blank-ballot rows carry no party and are not votes for a candidate.
    const votes = applyModeRule(c.lines) ?? 0;
    if (c.party === 'DEMOCRAT') out.dem += votes;
    if (c.party === 'REPUBLICAN') out.rep += votes;
    out.total += votes;
  }
  return out;
}

function stateResultsRows(dir: string, state: string, e: ElectionConfig, xw: Crosswalk) {
  const page = (file: string) => {
    const p = parseResultsPage(readFileSync(join(dir, file)));
    if (!p.official) throw new Error(`${file} is not marked official`);
    if (!p.election_date.startsWith(String(e.year))) throw new Error(`${file} is for ${p.election_date}, not ${e.year}`);
    return p;
  };
  if (e.contest === undefined) throw new Error(`${e.id}: no contest named in the series config`);
  const wide = statewideFile(e.year);
  const files = readdirSync(dir).filter((f) => f.startsWith(`${e.year}-`) && f !== wide).sort();
  if (files.length === 0) throw new Error(`${e.id}: no county pages for ${e.year} in ${dir}`);
  const rows: Row[] = files.flatMap((f) => {
    const p = page(f);
    const unit = xw.resolve(GA_SOS_SOURCE_ID, state, p.locality.replace(/ County$/, ''));
    return contestNamed(p, e.contest!).options.map((o) => ({ race_id: raceId(state, e), unit_id: unit, candidate: o.name, party: o.party, votes: o.votes }));
  });
  const statewide = page(wide);
  const contest = contestNamed(statewide, e.contest);
  const side = (group: 'D' | 'R') => contest.options.filter((o) => partyInfo(o.party).group === group).reduce((s, o) => s + o.votes, 0);
  return { rows, official: { dem: side('D'), rep: side('R'), total: contest.total }, asOf: statewide.as_of };
}

export function loadSeries(root: string, state: string): Series {
  if (UNSUPPORTED[state] !== undefined) throw new Error(`The swing-map series does not support ${state}: ${UNSUPPORTED[state]}.`);
  const rawRoot = join(root, 'data/raw');
  const xw = loadCrosswalk(root, readFileSync(join(root, 'data/crosswalk/units.csv'), 'utf8'));
  const counties = xw.units
    .filter((u) => u.state_po === state && u.kind !== 'unallocated')
    .map((u) => ({ fips: u.unit_id, name: u.name }))
    .sort((a, b) => (a.fips < b.fips ? -1 : 1));
  if (counties.length === 0) throw new Error(`No counties for "${state}"`);
  const ids = counties.map((c) => c.fips);
  const config = readConfig(root, state, ids);

  let tab: string | null = null;
  const countyFile = () => {
    const dir = snapshot(rawRoot, MEDSL_COUNTYPRES_SOURCE_ID);
    tab ??= readFileSync(join(dir, MEDSL_COUNTYPRES_FILE), 'utf8');
    return { tab, snapshot: dir.slice(-10) };
  };
  const federal = new Map<number, FecPresidential>();
  const fec = (year: number) => {
    let r = federal.get(year);
    if (r === undefined) {
      const file = FEC_FILES[year];
      if (file === undefined) throw new Error(`No federal results file for ${year}`);
      r = parseFecPresidential(readFileSync(join(snapshot(rawRoot, FEC_SOURCE_ID), file)));
      federal.set(year, r);
    }
    return r;
  };

  const elections = config.elections.map((e): ElectionData => {
    let rows: Row[];
    let official: PartyVotes | undefined;
    let national: ElectionData['national'] = null;
    let asOf: string;
    if (e.source === 'medsl-countypres') {
      if (e.office !== 'president') throw new Error(`${e.id}: the county file holds presidential results only`);
      const file = countyFile();
      const m = { source_id: MEDSL_COUNTYPRES_SOURCE_ID, year: String(e.year), state_po: state, race_id: raceId(state, e) } as RaceMapRow;
      rows = medslCountyAdapter(file.tab, m, xw).rows;
      asOf = file.snapshot;
      national = { dataset: nationalFromCountyFile(file.tab, e.year), official: fec(e.year).national };
    } else {
      const r = stateResultsRows(snapshot(rawRoot, GA_SOS_SOURCE_ID), state, e, xw);
      rows = r.rows;
      asOf = r.asOf;
      if (e.official === 'ga-sos') official = r.official;
    }
    if (e.official === 'fec') official = fec(e.year).states.get(state);
    if (official === undefined) throw new Error(`${e.id}: no official statewide total for ${state} from "${e.official}"`);
    const race = buildRace(raceId(state, e), ids, rows);
    assertComplete(race);
    return { config: e, race, official, national, asOf };
  });

  const stateFips = xw.stateFips(state);
  const metros: Series['metros'] = {};
  for (const [id, m] of Object.entries(config.metros ?? {})) {
    let members = m.counties;
    let source = m.source_url ?? '';
    if (m.cbsa !== undefined) {
      const rows = parseDelineation(readFileSync(join(snapshot(rawRoot, OMB_SOURCE_ID), OMB_FILE)));
      members = rows.filter((r) => r.cbsa === m.cbsa && r.metropolitan && r.fips.startsWith(stateFips)).map((r) => r.fips);
      source = 'OMB metropolitan area delineation, July 2023';
      const unknown = members.filter((f) => !ids.includes(f));
      if (members.length === 0 || unknown.length > 0) throw new Error(`Metro ${id} (${m.cbsa}): no counties of ${state}, or unknown ones: ${unknown.join(', ')}`);
    }
    metros[id] = { id, label: m.label, counties: [...members!].sort(), source };
  }

  let rings: Region[] = [];
  if (config.rings !== undefined) {
    const metro = metros[config.rings.metro]!.counties;
    const listed = config.rings.groups.flatMap((g) => g.counties ?? []);
    const outside = listed.filter((f) => !metro.includes(f));
    if (outside.length > 0) throw new Error(`Rings: ${outside.join(', ')} is not in ${config.rings.metro}`);
    rings = config.rings.groups.map((g) => ({
      id: g.id,
      label: g.label,
      counties: g.rest === true ? metro.filter((f) => !listed.includes(f)) : [...g.counties!].sort(),
    }));
    const covered = rings.flatMap((r) => r.counties);
    if (covered.length !== metro.length || new Set(covered).size !== metro.length) throw new Error('Rings do not cover the metro exactly once');
  }

  return { config, counties, elections, metros, rings, survey: config.survey ? loadSurvey(rawRoot, stateFips, config.survey, ids) : null };
}

function loadSurvey(rawRoot: string, stateFips: string, years: NonNullable<SeriesConfig['survey']>, ids: string[]): Map<string, SurveyRow> {
  const dir = snapshot(rawRoot, ACS_SOURCE_ID);
  const table = (year: number, name: string) => {
    const path = join(dir, acsFile(year, name, stateFips));
    if (!existsSync(path)) throw new Error(`No ${name} table for ${year}; run npm run series:fetch:acs`);
    return parseAcs(readFileSync(path), name);
  };
  const start = table(years.population_start, 'B01003');
  const end = table(years.population_end, 'B01003');
  const school = table(years.attainment, 'B15003');
  return new Map(
    ids.map((fips) => {
      const get = (rows: Map<string, Record<string, number>>, column: string) => {
        const v = rows.get(fips)?.[column];
        if (v === undefined) throw new Error(`Survey: no ${column} for county ${fips}`);
        return v;
      };
      return [fips, {
        populationStart: get(start, 'B01003_001E'),
        populationEnd: get(end, 'B01003_001E'),
        adults: get(school, 'B15003_001E'),
        // Bachelor's, master's, professional and doctorate degrees.
        degreeHolders: [22, 23, 24, 25].reduce((s, n) => s + get(school, `B15003_0${n}E`), 0),
      }];
    }),
  );
}
