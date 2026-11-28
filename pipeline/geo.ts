import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import mapshaper from 'mapshaper';
import { CENSUS_SLDL_FILE, CENSUS_SLDL_SOURCE_ID } from './fetch/alaska.ts';
import { CENSUS_CT_FILE, CENSUS_CT_SOURCE_ID, CENSUS_FILE, latestCensusSnapshot } from './fetch/census.ts';
import { latestSnapshot } from './lib/snapshot.ts';
import { verifySnapshot } from './lib/hash.ts';

export const GEO_VERSION = '2025c';
/** The 50 states and DC. Territories in the Census file are excluded. */
export const STATE_POS = [
  'AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DC', 'DE', 'FL', 'GA', 'HI', 'IA', 'ID', 'IL', 'IN', 'KS',
  'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN', 'MO', 'MS', 'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM', 'NV',
  'NY', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA', 'WI', 'WV', 'WY',
];

/**
 * States that get a TopoJSON from the county file: every state and DC except Alaska, which uses House districts
 * (D-035) from the Census state legislative district file.
 */
export const TOPO_STATES = STATE_POS.filter((s) => s !== 'AK');

export type UnitKind = 'county' | 'independent_city' | 'planning_region' | 'ak_house_district' | 'unallocated';

/**
 * Votes a source reports for a state but cannot tie to any map unit (MASTER_PLAN §3.3): unit `{state FIPS}999`, kind
 * `unallocated`, no geometry. Only states that need one have it. Rhode Island: ballots cast in the federal
 * precinct (federal-office ballots of voters outside any town). Alaska: "HD99", federal overseas absentee ballots.
 */
export const UNALLOCATED_STATES: Record<string, { fips: string; name: string }> = {
  AK: { fips: '02', name: 'Not assigned to a district' },
  RI: { fips: '44', name: 'Not assigned to a county' },
};

export const AK_DISTRICT_COUNT = 40;

/** Alaska House district unit id (MASTER_PLAN §3.3): `02H` plus the two-digit district number. */
export function akUnitId(district: number): string {
  if (!Number.isInteger(district) || district < 1 || district > AK_DISTRICT_COUNT) throw new Error(`No Alaska House district ${district}`);
  return `02H${String(district).padStart(2, '0')}`;
}

export interface Unit {
  unit_id: string;
  state_po: string;
  name: string;
  kind: UnitKind;
  geo_key: string;
  valid_from: string;
  valid_to: string;
}

/** Kind by rule: Census LSAD 25 = city that is a county equivalent; LSAD PL = CT planning region. */
export function kindFor(lsad: string): UnitKind {
  if (lsad === '25') return 'independent_city';
  if (lsad === 'PL') return 'planning_region';
  return 'county';
}

const COLUMNS = ['unit_id', 'state_po', 'name', 'kind', 'geo_key', 'valid_from', 'valid_to'] as const;

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function unitsToCsv(units: Unit[]): string {
  const lines: string[] = [COLUMNS.join(',')];
  for (const u of units) lines.push(COLUMNS.map((c) => csvCell(u[c])).join(','));
  return lines.join('\n') + '\n';
}

export function parseUnitsCsv(text: string): Unit[] {
  return parse(text, { columns: true, skip_empty_lines: true }) as Unit[];
}

async function runZip(zipPath: string, commands: string, outName: string): Promise<string> {
  const out = await mapshaper.applyCommands(commands, { 'in.zip': readFileSync(zipPath) });
  return String(out[outName]);
}

export interface GeoOutputs {
  unitsCsv: string;
  unitsJson: string;
  /** TopoJSON text (layer `counties`) by state postal code: TOPO_STATES, plus Alaska's House districts. */
  topos: Record<string, string>;
  /** TopoJSON text (layer `counties`) with every mapped unit of every state and DC, for the national view. */
  national: string;
  /** ct_town_to_region.csv: the 169 Connecticut towns and the planning region each belongs to (Census 2025). */
  ctTownCsv: string;
}

export const CT_TOWN_COLUMNS = ['town', 'unit_id', 'town_geoid'] as const;

/** Town to planning region from the Census county-subdivision file, whose COUNTYFP is the planning region. */
async function buildCtTowns(rawRoot: string): Promise<string> {
  const snap = latestSnapshot(rawRoot, CENSUS_CT_SOURCE_ID);
  const problems = verifySnapshot(snap);
  if (problems.length > 0) throw new Error(`Raw integrity failed:\n${problems.join('\n')}`);
  const attrs = parse(await runZip(join(snap, CENSUS_CT_FILE), '-i in.zip -o format=csv out.csv', 'out.csv'), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const rows = attrs
    .filter((r) => r.STUSPS === 'CT')
    .map((r) => ({ town: r.NAME!, unit_id: `${r.STATEFP}${r.COUNTYFP}`, town_geoid: r.GEOID! }))
    .sort((a, b) => (a.town < b.town ? -1 : a.town > b.town ? 1 : 0));
  return [CT_TOWN_COLUMNS.join(','), ...rows.map((r) => CT_TOWN_COLUMNS.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
}

/**
 * Alaska's 40 House districts and their TopoJSON, from the Census state legislative district file. The geometry id
 * is the unit id. The layer is named `counties` like every other state's, which is what the map reads. Alaska spans
 * the antimeridian, so the box is 360 degrees wide and needs finer quantization than other states.
 */
async function buildAkDistricts(rawRoot: string): Promise<{ units: Unit[]; topo: string }> {
  const snap = latestSnapshot(rawRoot, CENSUS_SLDL_SOURCE_ID);
  const problems = verifySnapshot(snap);
  if (problems.length > 0) throw new Error(`Raw integrity failed:\n${problems.join('\n')}`);
  const zip = join(snap, CENSUS_SLDL_FILE);
  const attrs = parse(await runZip(zip, '-i in.zip -o format=csv out.csv', 'out.csv'), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const numbers = attrs.map((r) => Number(r.SLDLST)).sort((a, b) => a - b);
  if (numbers.length !== AK_DISTRICT_COUNT || numbers.some((n, i) => n !== i + 1)) {
    throw new Error(`Alaska district file: expected districts 1-${AK_DISTRICT_COUNT}, got ${numbers.join(',')}`);
  }
  const units: Unit[] = numbers.map((n) => ({
    unit_id: akUnitId(n),
    state_po: 'AK',
    name: `District ${n}`,
    kind: 'ak_house_district',
    geo_key: akUnitId(n),
    valid_from: GEO_VERSION,
    valid_to: '',
  }));
  const text = await runZip(
    zip,
    `-i in.zip -each "unit='02H'+SLDLST.slice(1)" -sort unit -filter-fields unit ` +
      `-simplify visvalingam weighted 30% keep-shapes -rename-layers counties ` +
      `-o format=topojson quantization=100000 id-field=unit out.json`,
    'out.json',
  );
  return { units, topo: JSON.stringify(JSON.parse(text)) + '\n' };
}

/**
 * Every mapped unit in one file for the national view: counties of the 50 states and DC except Alaska, plus
 * Alaska's House districts. The geometry id is the unit id. Simplified harder than the state files.
 */
async function buildNational(rawRoot: string, countyZip: string): Promise<string> {
  const sldl = join(latestSnapshot(rawRoot, CENSUS_SLDL_SOURCE_ID), CENSUS_SLDL_FILE);
  const states = TOPO_STATES.map((s) => `'${s}'`).join(',');
  const out = await mapshaper.applyCommands(
    `-i county.zip name=counties -filter "[${states}].indexOf(STUSPS) > -1" -each "unit=GEOID" -filter-fields unit ` +
      `-i ak.zip name=ak -each "unit='02H'+SLDLST.slice(1)" -filter-fields unit ` +
      `-merge-layers target=counties,ak name=counties -sort unit ` +
      `-simplify visvalingam weighted 6% keep-shapes -o format=topojson quantization=100000 id-field=unit out.json`,
    { 'county.zip': readFileSync(countyZip), 'ak.zip': readFileSync(sldl) },
  );
  return JSON.stringify(JSON.parse(String(out['out.json']))) + '\n';
}

export async function buildGeo(rawRoot: string): Promise<GeoOutputs> {
  const snap = latestCensusSnapshot(rawRoot);
  const problems = verifySnapshot(snap);
  if (problems.length > 0) throw new Error(`Raw integrity failed:\n${problems.join('\n')}`);
  const zip = join(snap, CENSUS_FILE);

  const attrs = parse(await runZip(zip, '-i in.zip -o format=csv out.csv', 'out.csv'), {
    columns: true,
    skip_empty_lines: true,
  }) as Record<string, string>[];
  const states = new Set(STATE_POS);
  const units: Unit[] = attrs
    .filter((r) => states.has(r.STUSPS!) && r.STUSPS !== 'AK') // Alaska boroughs are not map units (D-035)
    .map((r) => ({
      unit_id: r.GEOID!,
      state_po: r.STUSPS!,
      name: r.NAME!,
      kind: kindFor(r.LSAD!),
      geo_key: r.GEOID!,
      valid_from: GEO_VERSION,
      valid_to: '',
    }));
  const ak = await buildAkDistricts(rawRoot);
  units.push(...ak.units);
  for (const [st, { fips, name }] of Object.entries(UNALLOCATED_STATES)) {
    units.push({ unit_id: `${fips}999`, state_po: st, name, kind: 'unallocated', geo_key: '', valid_from: GEO_VERSION, valid_to: '' });
  }
  units.sort((a, b) => (a.unit_id < b.unit_id ? -1 : a.unit_id > b.unit_id ? 1 : 0));

  // Unprojected, topology-preserving simplification, quantized; geometry id = GEOID.
  const fipsOf = new Map<string, string>();
  for (const u of units) fipsOf.set(u.state_po, u.unit_id.slice(0, 2));
  const topos: Record<string, string> = { AK: ak.topo };
  for (const st of TOPO_STATES) {
    const text = await runZip(
      zip,
      `-i in.zip -filter "STATEFP == '${fipsOf.get(st)}'" -filter-fields GEOID ` +
        `-simplify visvalingam weighted 15% keep-shapes -rename-layers counties ` +
        `-o format=topojson quantization=10000 id-field=GEOID out.json`,
      'out.json',
    );
    topos[st] = JSON.stringify(JSON.parse(text)) + '\n';
  }

  return {
    unitsCsv: unitsToCsv(units),
    unitsJson: JSON.stringify(units) + '\n',
    topos,
    national: await buildNational(rawRoot, zip),
    ctTownCsv: await buildCtTowns(rawRoot),
  };
}
