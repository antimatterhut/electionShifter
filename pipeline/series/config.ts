/** A state's series definition: data/series/<ST>/series.json. Counties are FIPS codes; it holds no candidate names. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ElectionConfig {
  id: string;
  year: number;
  office: string;
  label: string;
  midterm?: boolean;
  /** Where county votes come from. */
  source: 'medsl-countypres' | 'ga-sos';
  /** Contest name in the source, when the source holds several. */
  contest?: string;
  /** Whose statewide totals the county sums are checked against. */
  official: 'fec' | 'ga-sos';
  /** The record behind a "certified" label. Without it, or if the check fails, the election is not certified. */
  certification?: { by: string; date: string };
}

export interface MetroConfig {
  label: string;
  /** OMB metropolitan area code; the counties of it that lie in this state. */
  cbsa?: string;
  /** Or an explicit list, with the address that defines it. */
  counties?: string[];
  source_url?: string;
}

export interface RingConfig {
  id: string;
  label: string;
  counties?: string[];
  /** Every county of the metro not listed in another ring. */
  rest?: boolean;
}

export interface SeriesConfig {
  state: string;
  slug: string;
  name: string;
  elections: ElectionConfig[];
  pairs: [string, string][];
  midterm_trend: 'state' | 'midterm_national';
  /** National two-party margin of a midterm, only from a sourced file (plantwo.md D8). */
  midterm_national?: { election: string; margin_points: number; source_url: string };
  metros?: Record<string, MetroConfig>;
  default_metro?: string;
  rings?: { metro: string; groups: RingConfig[] };
  highlights?: string[];
  /** Highlighted counties labeled on statewide maps: all (default), or only those outside the default metro. */
  statewide_labels?: 'all' | 'outside_metro';
  counter_current?: [string, string];
  growth?: [string, string];
  retention?: [string, string];
  survey?: { population_start: number; population_end: number; attainment: number };
}

/** Throws on anything that would make a map silently wrong: unknown ids, counties of another state. */
export function checkConfig(c: SeriesConfig, stateCounties: readonly string[]): SeriesConfig {
  const fail = (what: string): never => {
    throw new Error(`Series config ${c.state}: ${what}`);
  };
  const known = new Set(stateCounties);
  const ids = c.elections.map((e) => e.id);
  if (new Set(ids).size !== ids.length) fail('two elections share an id');
  c.elections.forEach((e, i) => {
    if (i > 0 && e.year <= c.elections[i - 1]!.year) fail('elections must be listed oldest first, one per year');
  });
  const order = (id: string) => {
    const i = ids.indexOf(id);
    return i < 0 ? fail(`unknown election "${id}"`) : i;
  };
  for (const pair of [...c.pairs, c.counter_current, c.growth, c.retention]) {
    if (pair !== undefined && order(pair[0]) >= order(pair[1])) fail(`pair ${pair.join(' to ')} is not earlier to later`);
  }
  const counties = (list: readonly string[], where: string) => {
    for (const f of list) if (!known.has(f)) fail(`${where}: ${f} is not a county of ${c.state}`);
    if (new Set(list).size !== list.length) fail(`${where}: a county is listed twice`);
  };
  counties(c.highlights ?? [], 'highlights');
  if (c.statewide_labels !== undefined && !['all', 'outside_metro'].includes(c.statewide_labels)) fail(`unknown statewide_labels "${c.statewide_labels}"`);
  for (const [id, m] of Object.entries(c.metros ?? {})) {
    if ((m.cbsa === undefined) === (m.counties === undefined)) fail(`metro ${id} needs either "cbsa" or "counties"`);
    if (m.counties !== undefined && m.source_url === undefined) fail(`metro ${id}: a county list needs a source_url`);
    counties(m.counties ?? [], `metro ${id}`);
  }
  if (c.default_metro !== undefined && c.metros?.[c.default_metro] === undefined) fail(`unknown default metro "${c.default_metro}"`);
  if (c.rings !== undefined) {
    if (c.metros?.[c.rings.metro] === undefined) fail(`rings use unknown metro "${c.rings.metro}"`);
    counties(c.rings.groups.flatMap((g) => g.counties ?? []), 'rings');
    if (c.rings.groups.filter((g) => g.rest === true).length > 1) fail('only one ring can take the rest');
  }
  return c;
}

export function readConfig(root: string, state: string, stateCounties: readonly string[]): SeriesConfig {
  if (!/^[A-Z]{2}$/.test(state)) throw new Error(`"${state}" is not a state code`);
  const c = JSON.parse(readFileSync(join(root, 'data/series', state, 'series.json'), 'utf8')) as SeriesConfig;
  if (c.state !== state) throw new Error(`data/series/${state}/series.json is for ${c.state}`);
  return checkConfig(c, stateCounties);
}
