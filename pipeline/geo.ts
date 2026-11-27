import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import mapshaper from 'mapshaper';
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
 * States that get a county TopoJSON. Alaska is excluded: it uses House districts (D-035), built in Phase 15.
 * Every other state and DC is built from the one current Census file.
 */
export const TOPO_STATES = STATE_POS.filter((s) => s !== 'AK');

export type UnitKind = 'county' | 'independent_city' | 'planning_region' | 'unallocated';

/**
 * Votes a source reports for a state but cannot tie to any county (MASTER_PLAN §3.3): unit `{state FIPS}999`, kind
 * `unallocated`, no geometry. Only states that need one have it. Rhode Island: ballots cast in the federal
 * precinct (federal-office ballots of voters outside any town).
 */
export const UNALLOCATED_STATES: Record<string, string> = { RI: '44' };
export const UNALLOCATED_NAME = 'Not assigned to a county';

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
  /** County TopoJSON text by state postal code, for TOPO_STATES. */
  topos: Record<string, string>;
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
    .filter((r) => states.has(r.STUSPS!))
    .map((r) => ({
      unit_id: r.GEOID!,
      state_po: r.STUSPS!,
      name: r.NAME!,
      kind: kindFor(r.LSAD!),
      geo_key: r.GEOID!,
      valid_from: GEO_VERSION,
      valid_to: '',
    }))
    ;
  for (const [st, fips] of Object.entries(UNALLOCATED_STATES)) {
    units.push({ unit_id: `${fips}999`, state_po: st, name: UNALLOCATED_NAME, kind: 'unallocated', geo_key: '', valid_from: GEO_VERSION, valid_to: '' });
  }
  units.sort((a, b) => (a.unit_id < b.unit_id ? -1 : a.unit_id > b.unit_id ? 1 : 0));

  // Unprojected, topology-preserving simplification, quantized; geometry id = GEOID.
  const fipsOf = new Map<string, string>();
  for (const u of units) fipsOf.set(u.state_po, u.unit_id.slice(0, 2));
  const topos: Record<string, string> = {};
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
    ctTownCsv: await buildCtTowns(rawRoot),
  };
}
