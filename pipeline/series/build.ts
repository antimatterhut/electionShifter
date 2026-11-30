/**
 * The images of a series as SVG text. Each image has a type (its folder) and a file name. Titles, subtitles, source
 * and status lines are composed here from the loaded data; no candidate is named.
 */
import { retentionPct, swing } from '../../src/domain/series.ts';
import { verifySeries, type Verification } from './check.ts';
import { election, pairRows, stateTotals, totals, type PairRow } from './compute.ts';
import type { SeriesConfig } from './config.ts';
import { SOURCE_NAMES, type Series } from './load.ts';
import { countyMap, type CountyMapSpec } from './render/countymap.ts';
import { CONTENT_WIDTH } from './render/layout.ts';
import { pointLegend } from './render/legend.ts';
import { stateGeometry, type StateGeometry } from './render/map.ts';
import { loadFonts, pointColor, type Fonts } from './render/theme.ts';

export const IMAGE_TYPES = ['swing', 'metro_swing'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export type StatewideLabels = NonNullable<SeriesConfig['statewide_labels']>;
/** Leader length worth spending to keep a label off the map: high when many labels crowd one area, low when few. */
const COVER = { all: 400, outside_metro: 110, metro: 60 };

export interface Image {
  type: ImageType;
  /** File name without extension. */
  name: string;
  svg: string;
}

export interface BuildOptions {
  only?: ImageType[];
  /** Pairs as [earlier id, later id]; every configured pair when omitted. */
  pairs?: [string, string][];
  metro?: string;
  /** Which highlighted counties the statewide map labels; the series' setting when omitted. */
  labels?: StatewideLabels;
}

interface Context {
  labels: StatewideLabels;
  series: Series;
  fonts: Fonts;
  geo: StateGeometry;
  verification: Verification;
}

/** A change in margin or a swing: which side, and by how many points. */
export function sided(points: number): string {
  const v = Math.abs(points).toFixed(1);
  return v === '0.0' ? '0.0' : `${points > 0 ? 'D' : 'R'}+${v}`;
}

const years = (c: Context, from: string, to: string) => `${election(c.series, from).config.year} to ${election(c.series, to).config.year}`;

const list = (items: (string | number)[]) =>
  items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

function statusOf(c: Context, ids: string[]): { unofficial: boolean; line: string } {
  const unofficial = ids.filter((id) => c.verification.status.get(id) !== 'certified');
  if (unofficial.length > 0) {
    const dated = unofficial.map((id) => `${election(c.series, id).config.label} figures as of ${election(c.series, id).asOf}`);
    return { unofficial: true, line: `Status: UNOFFICIAL. ${dated.join('; ')}.` };
  }
  const configs = ids.map((id) => election(c.series, id).config);
  const federal = configs.filter((e) => e.official === 'fec').map((e) => e.year);
  const parts = federal.length === 0 ? [] : [`${list(federal)} county sums are within 0.05% of Federal Election Commission statewide totals`];
  for (const e of configs.filter((x) => x.official !== 'fec')) {
    parts.push(`${e.year} was certified by the ${e.certification!.by} on ${e.certification!.date}, and county sums equal the statewide totals`);
  }
  return { unofficial: false, line: `Status: certified results. ${parts.join('. ')}.` };
}

function sourceLine(c: Context, ids: string[]): string {
  const bySource = new Map<string, number[]>();
  for (const id of ids) {
    const e = election(c.series, id).config;
    bySource.set(SOURCE_NAMES[e.source], [...(bySource.get(SOURCE_NAMES[e.source]) ?? []), e.year]);
  }
  const results = [...bySource].map(([name, y]) => `${name} (${y.join(', ')})`).join('; ');
  return `Source: county results from ${results}. Boundaries: U.S. Census Bureau, 2025.`;
}

/** Said whenever a presidential election is compared with a midterm. */
function turnoutNote(c: Context, from: string, to: string): string[] {
  const a = election(c.series, from).config;
  const b = election(c.series, to).config;
  if (a.midterm === b.midterm) return [];
  const kept = Math.round(retentionPct(stateTotals(c.series, from), stateTotals(c.series, to)));
  return [`This compares the ${a.label} race with the ${b.label} race, a midterm in which ${kept}% as many votes were cast statewide.`];
}

const statewideSwing = (c: Context, from: string, to: string) => swing(stateTotals(c.series, from), stateTotals(c.series, to));

function swingSpec(c: Context, from: string, to: string, rows: PairRow[]) {
  const a = election(c.series, from).config;
  const b = election(c.series, to).config;
  const status = statusOf(c, [from, to]);
  return {
    status,
    subtitle: `Change in two-party margin, ${a.label} to ${b.label}. Statewide: ${sided(statewideSwing(c, from, to))} points.`,
    legend: (top: number) => pointLegend(c.fonts, top),
    footer: { notes: turnoutNote(c, from, to), source: sourceLine(c, [from, to]), status: status.line },
    fills: rows.map((r) => ({
      fips: r.fips, fill: pointColor(r.swing), value: r.swing,
      name: `${r.name}: swing ${sided(r.swing)} points (margin ${sided(r.marginFrom)} to ${sided(r.marginTo)})`,
    })),
  };
}

const labelFor = (r: PairRow): CountyMapSpec['labels'][number] => ({ fips: r.fips, lines: [r.name, sided(r.swing)] });

const metroName = (c: Context, id: string) => `${c.series.metros[id]!.label} (${c.series.metros[id]!.counties.length} counties)`;

const fileName = (c: Context, kind: string, from: string, to: string, metro?: string) => {
  const suffix = metro === undefined || metro === c.series.config.default_metro ? '' : `_${metro}`;
  return `${c.series.config.state.toLowerCase()}_${kind}_${election(c.series, from).config.year}_${election(c.series, to).config.year}${suffix}`;
};

function swingMap(c: Context, from: string, to: string, metroId: string | undefined): Image {
  const rows = pairRows(c.series, from, to);
  const s = swingSpec(c, from, to, rows);
  const metro = metroId === undefined ? undefined : c.series.metros[metroId]!;
  const byFips = new Map(rows.map((r) => [r.fips, r]));
  const highlights = c.series.config.highlights ?? [];
  const insideOnly = c.labels === 'outside_metro' && metro !== undefined;
  const labeled = insideOnly ? highlights.filter((f) => !metro.counties.includes(f)) : highlights;
  const pointer = insideOnly && labeled.length < highlights.length ? [`Counties of the ${metro.label} are labeled on its own map.`] : [];
  const svg = countyMap(c.fonts, c.geo, {
    header: { title: `${c.series.config.name}: county swing, ${years(c, from, to)}`, subtitle: s.subtitle, unofficial: s.status.unofficial },
    legend: s.legend,
    footer: { ...s.footer, notes: [...pointer, ...s.footer.notes] },
    counties: s.fills,
    outline: metro === undefined ? undefined : { counties: metro.counties, label: `Outline: ${metroName(c, metroId!)}` },
    labels: labeled.map((f) => labelFor(byFips.get(f)!)),
    labelCover: COVER[c.labels],
    // Narrower than the page, so labels have paper beside the map.
    mapWidth: labeled.length === 0 ? CONTENT_WIDTH : CONTENT_WIDTH - 130,
    maxMapHeight: 760,
  });
  const variant = c.labels === (c.series.config.statewide_labels ?? 'all') ? '' : `_labels_${c.labels}`;
  return { type: 'swing', name: fileName(c, 'swing', from, to, metroId) + variant, svg };
}

function metroSwingMap(c: Context, from: string, to: string, metroId: string): Image {
  const metro = c.series.metros[metroId]!;
  const rows = pairRows(c.series, from, to).filter((r) => metro.counties.includes(r.fips));
  const s = swingSpec(c, from, to, rows);
  const region = swing(totals(election(c.series, from), metro.counties), totals(election(c.series, to), metro.counties));
  const a = election(c.series, from).config;
  const b = election(c.series, to).config;
  const svg = countyMap(c.fonts, c.geo, {
    header: { title: `${metro.label}: county swing, ${years(c, from, to)}`, subtitle: `Change in two-party margin, ${a.label} to ${b.label}. These counties together: ${sided(region)} points.`, unofficial: s.status.unofficial },
    legend: s.legend,
    footer: { ...s.footer, notes: [`${metro.counties.length} counties: ${metro.source}.`, ...s.footer.notes] },
    counties: s.fills,
    labels: rows.map(labelFor),
    labelCover: COVER.metro,
    mapWidth: CONTENT_WIDTH,
    maxMapHeight: 800,
  });
  return { type: 'metro_swing', name: fileName(c, 'swing_metro', from, to, metroId), svg };
}

export async function buildImages(root: string, series: Series, options: BuildOptions = {}): Promise<Image[]> {
  const fips = series.counties[0]!.fips.slice(0, 2);
  const c: Context = {
    labels: options.labels ?? series.config.statewide_labels ?? 'all',
    series,
    fonts: loadFonts(root),
    geo: await stateGeometry(root, fips, series.counties.map((x) => x.fips)),
    verification: verifySeries(series),
  };
  if (options.metro !== undefined && series.metros[options.metro] === undefined) throw new Error(`No metro "${options.metro}" in the series`);
  const metro = options.metro ?? series.config.default_metro;
  const only = new Set<ImageType>(options.only ?? IMAGE_TYPES);
  const images: Image[] = [];
  for (const [from, to] of options.pairs ?? series.config.pairs) {
    if (only.has('swing')) images.push(swingMap(c, from, to, metro));
    if (only.has('metro_swing') && metro !== undefined) images.push(metroSwingMap(c, from, to, metro));
  }
  return images;
}
