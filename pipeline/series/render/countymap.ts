/** A complete county map image: header, legend, colored counties with outlines and labels, and the footer. */
import { placeLabels } from './labels.ts';
import { projectMap, type StateGeometry } from './map.ts';
import { document, footer, header, type Footer, type Header } from './layout.ts';
import type { Block } from './legend.ts';
import { tag, text } from './svg.ts';
import { COUNTY_LINE, PAPER, REGION_LINE, SIZE, STATE_LINE, WIDTH, type Fonts } from './theme.ts';

export interface CountyFill {
  fips: string;
  fill: string;
  /** The number the color stands for, kept on the shape for checking. */
  value: number;
  /** Accessible name. */
  name: string;
}

export interface CountyMapSpec {
  header: Header;
  legend(top: number): Block;
  footer: Footer;
  /** The counties to draw, each with its color. */
  counties: CountyFill[];
  /** A group of drawn counties to outline heavily, for example a metro area, with its name in the key. */
  outline?: { counties: string[]; label: string };
  /** Counties to label: two short lines each. */
  labels: { fips: string; lines: [string, string] }[];
  /** Leader line length worth spending to keep a label off the map (labels.ts). */
  labelCover: number;
  /** Width the map may use; narrower leaves paper beside it for labels. */
  mapWidth: number;
  maxMapHeight: number;
}

const LINE = 1.12;
/** The widest values a label can show; room for them is always reserved. */
const WIDEST_VALUES = ['D+88.8', 'R+88.8'];
/** Paper above and below the map that labels may use. */
const BLEED = 14;

export function countyMap(fonts: Fonts, geo: StateGeometry, spec: CountyMapSpec): string {
  const head = header(fonts, spec.header);
  const legend = spec.legend(head.height);
  let top = head.height + legend.height;
  let body = head.svg + legend.svg;
  if (spec.outline !== undefined) {
    const label = spec.outline.label;
    const x = (WIDTH - 24 - fonts.width(label, SIZE.legend)) / 2;
    body += tag('line', { x1: x, x2: x + 18, y1: top + 11, y2: top + 11, stroke: REGION_LINE, 'stroke-width': 2.2 });
    body += text(x + 24, top + 15, label, SIZE.legend, { 'data-role': 'outline-key' });
    top += 22;
  }
  top += BLEED;
  const drawn = spec.counties.map((c) => c.fips);
  const map = projectMap(geo, { x: (WIDTH - spec.mapWidth) / 2, y: top, width: spec.mapWidth, maxHeight: spec.maxMapHeight }, drawn);
  const byFips = new Map(spec.counties.map((c) => [c.fips, c]));
  body += tag('g', { 'data-role': 'counties', stroke: COUNTY_LINE, 'stroke-width': 0.7, 'stroke-linejoin': 'round' },
    map.shapes.map((s) => {
      const c = byFips.get(s.fips)!;
      return tag('path', { d: s.d, fill: c.fill, 'data-fips': s.fips, 'data-value': c.value.toFixed(4) }, tag('title', {}, c.name.replace(/&/g, '&amp;')));
    }).join(''));
  body += tag('path', { d: map.outline, fill: 'none', stroke: STATE_LINE, 'stroke-width': 0.9, 'stroke-linejoin': 'round' });
  if (spec.outline !== undefined) {
    body += tag('path', { d: map.regionOutline(spec.outline.counties), fill: 'none', stroke: REGION_LINE, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'data-role': 'region-outline' });
  }

  const shape = new Map(map.shapes.map((s) => [s.fips, s]));
  const size = SIZE.label;
  const requests = spec.labels.map((l) => {
    const s = shape.get(l.fips);
    if (s === undefined) throw new Error(`Label for ${l.fips}, which is not on the map`);
    // The second line reserves the width of the widest value, so labels sit in the same places on every map of a series.
    const width = Math.max(fonts.width(l.lines[0], size, 600), fonts.width(l.lines[1], size), ...WIDEST_VALUES.map((v) => fonts.width(v, size)));
    return { id: l.fips, rings: s.rings, width: width + 2, height: size * LINE * 2 };
  });
  const area = { x: 6, y: top - BLEED, width: WIDTH - 12, height: map.height + 2 * BLEED };
  const placed = placeLabels(requests, area, map.shapes.map((s) => s.rings), spec.labelCover);
  // Leader lines under all label text, so a halo is never cut by a line.
  body += placed.map((p) => p.leader === null ? '' :
    tag('line', { x1: p.leader.from[0], y1: p.leader.from[1], x2: p.leader.to[0], y2: p.leader.to[1], stroke: PAPER, 'stroke-width': 3 }) +
    tag('line', { x1: p.leader.from[0], y1: p.leader.from[1], x2: p.leader.to[0], y2: p.leader.to[1], stroke: REGION_LINE, 'stroke-width': 1, 'data-leader': p.id }) +
    tag('circle', { cx: p.leader.from[0], cy: p.leader.from[1], r: 2.4, fill: REGION_LINE, stroke: PAPER, 'stroke-width': 1 })).join('');
  const halo = { stroke: PAPER, 'stroke-width': 3.6,'stroke-linejoin': 'round', 'paint-order': 'stroke', 'text-anchor': 'middle' };
  body += placed.map((p, i) => {
    const l = spec.labels[i]!;
    const cx = p.box.x + p.box.width / 2;
    return tag('g', { 'data-label': p.id, 'data-box': [p.box.x, p.box.y, p.box.width, p.box.height].map((v) => v.toFixed(2)).join(' ') },
      text(cx, p.box.y + size * 0.88, l.lines[0], size, { weight: 600, ...halo }) +
      text(cx, p.box.y + size * 0.88 + size * LINE, l.lines[1], size, halo));
  }).join('');

  const foot = footer(fonts, top + map.height + BLEED, spec.footer);
  body += foot.svg;
  return document(fonts, top + map.height + BLEED + foot.height, body, spec.header.title);
}
