// The national map: every county (Alaska: House district) of every state, with Alaska and Hawaii as insets.
import { geoAlbersUsa, geoPath } from 'd3-geo';
import { feature, merge, mesh } from 'topojson-client';
import { paintMap } from './map.ts';

export const NATIONAL_W = 975;
export const NATIONAL_H = 610;
const NS = 'http://www.w3.org/2000/svg';

/** Small eastern states are labeled in a column at the right edge, joined to the state by a line. */
const CALLOUTS = ['MA', 'RI', 'CT', 'NJ', 'DE', 'MD', 'DC'];
/** Hand adjustments (map units) where the middle of a state's largest shape is a poor place for its label. */
const NUDGE: Record<string, [number, number]> = { FL: [10, 0], LA: [-8, 0], MI: [5, 12], KY: [5, 3] };

function el(name: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/**
 * Draws the national map. `stateOfFips` turns the first two digits of a unit id into a state code. Only one county is
 * in the tab order at a time; arrow keys move between counties and Page Up / Page Down between states.
 */
export function renderNationalMap(topo: any, stateOfFips: ReadonlyMap<string, string>): SVGSVGElement {
  const stateOf = (id: unknown) => stateOfFips.get(String(id).slice(0, 2)) ?? '';
  const fc = feature(topo, topo.objects.counties) as unknown as GeoJSON.FeatureCollection;
  // Right margin leaves room for the label column.
  const projection = geoAlbersUsa().fitExtent(
    [
      [5, 5],
      [NATIONAL_W - 45, NATIONAL_H - 5],
    ],
    fc,
  );
  const path = geoPath(projection);

  const svg = el('svg', { viewBox: `0 0 ${NATIONAL_W} ${NATIONAL_H}`, role: 'group', 'aria-label': 'National county map' }) as SVGSVGElement;
  svg.id = 'map';
  const defs = el('defs', {});
  defs.innerHTML = `<pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#fff"/><line x1="0" y1="0" x2="0" y2="4" stroke="#888" stroke-width="1.4"/></pattern>`;
  svg.appendChild(defs);

  const units = el('g', {});
  const features = [...fc.features].sort((a, b) => (String((a as any).id) < String((b as any).id) ? -1 : 1));
  for (const f of features) {
    const id = String((f as any).id);
    const p = el('path', { d: path(f) ?? '', 'data-unit': id, 'data-state': stateOf(id), tabindex: -1, stroke: '#fff', 'stroke-width': 0.2 });
    p.appendChild(el('title', {}));
    units.appendChild(p);
  }
  svg.appendChild(units);

  const geometries: any[] = topo.objects.counties.geometries;
  const borders = mesh(topo, topo.objects.counties, (a: any, b: any) => stateOf(a.id) !== stateOf(b.id));
  svg.appendChild(el('path', { class: 'state-borders', d: path(borders) ?? '', fill: 'none', stroke: '#222', 'stroke-width': 0.8, 'stroke-linejoin': 'round', 'pointer-events': 'none' }));

  // Frames around the two insets.
  for (const st of ['AK', 'HI']) {
    const own = { type: 'FeatureCollection' as const, features: features.filter((f) => stateOf((f as any).id) === st) };
    const [[x0, y0], [x1, y1]] = path.bounds(own);
    svg.appendChild(el('rect', { class: 'inset', 'data-inset': st, x: (x0 - 4).toFixed(1), y: (y0 - 4).toFixed(1), width: (x1 - x0 + 8).toFixed(1), height: (y1 - y0 + 8).toFixed(1), fill: 'none', stroke: '#999', 'stroke-width': 0.8, 'pointer-events': 'none' }));
  }

  // State labels only (MASTER_PLAN §5).
  const labels = el('g', { class: 'state-labels', 'pointer-events': 'none', 'font-size': 11, 'font-weight': 700, 'text-anchor': 'middle' });
  const text = (st: string, x: number, y: number) => {
    const t = el('text', { x: x.toFixed(1), y: y.toFixed(1), fill: '#111', stroke: '#fff', 'stroke-width': 2.5, 'paint-order': 'stroke', 'data-label': st });
    t.textContent = st;
    labels.appendChild(t);
  };
  const callouts: { st: string; x: number; y: number }[] = [];
  for (const st of [...new Set(stateOfFips.values())].sort()) {
    const own = geometries.filter((g) => stateOf(g.id) === st);
    if (own.length === 0) continue;
    const shape = merge(topo, own) as unknown as GeoJSON.MultiPolygon;
    let best: GeoJSON.Polygon | null = null;
    let bestArea = -1;
    for (const coordinates of shape.coordinates) {
      const polygon: GeoJSON.Polygon = { type: 'Polygon', coordinates };
      const area = path.area(polygon);
      if (area > bestArea) {
        best = polygon;
        bestArea = area;
      }
    }
    const [cx, cy] = path.centroid(best!);
    if (CALLOUTS.includes(st)) callouts.push({ st, x: cx, y: cy });
    else {
      const [dx, dy] = NUDGE[st] ?? [0, 0];
      text(st, cx + dx, cy + dy + 4);
    }
  }
  // The column keeps the states in north-to-south order with fixed spacing, so labels never collide.
  callouts.sort((a, b) => a.y - b.y);
  const column = NATIONAL_W - 16;
  let y = callouts.length > 0 ? callouts[0]!.y : 0;
  for (const c of callouts) {
    y = Math.max(y, c.y);
    labels.appendChild(el('line', { x1: c.x.toFixed(1), y1: c.y.toFixed(1), x2: column - 11, y2: y.toFixed(1), stroke: '#555', 'stroke-width': 0.6 }));
    text(c.st, column, y + 4);
    y += 15;
  }
  svg.appendChild(labels);

  paintMap(svg, () => ({ fill: null, label: 'Loading' }));
  addArrowKeys(svg);
  return svg;
}

function addArrowKeys(svg: SVGSVGElement): void {
  const paths = [...svg.querySelectorAll<SVGPathElement>('path[data-unit]')];
  let current = paths[0];
  current?.setAttribute('tabindex', '0');
  const makeCurrent = (p: SVGPathElement) => {
    current?.setAttribute('tabindex', '-1');
    current = p;
    p.setAttribute('tabindex', '0');
  };
  svg.addEventListener('focusin', (e) => {
    const p = (e.target as Element).closest?.('path[data-unit]') as SVGPathElement | null;
    if (p) makeCurrent(p);
  });
  const firstOfState = paths.filter((p, i) => i === 0 || paths[i - 1]!.dataset.state !== p.dataset.state);
  svg.addEventListener('keydown', (e) => {
    const p = (e.target as Element).closest?.('path[data-unit]') as SVGPathElement | null;
    if (!p) return;
    const i = paths.indexOf(p);
    const s = firstOfState.findIndex((f) => f.dataset.state === p.dataset.state);
    const to: Record<string, SVGPathElement | undefined> = {
      ArrowRight: paths[i + 1],
      ArrowDown: paths[i + 1],
      ArrowLeft: paths[i - 1],
      ArrowUp: paths[i - 1],
      PageDown: firstOfState[s + 1],
      PageUp: firstOfState[s - 1],
      Home: paths[0],
      End: paths[paths.length - 1],
    };
    if (!(e.key in to)) return;
    e.preventDefault();
    to[e.key]?.focus();
  });
}
