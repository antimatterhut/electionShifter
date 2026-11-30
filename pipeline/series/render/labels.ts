/**
 * Deterministic county labels. A label sits on its county when it fits there (it may overhang by a few units);
 * otherwise it goes beside it with a leader line, weighing a short line against covering other counties. Labels never overlap each other, leave the canvas area,
 * cover another label's county point, or cross another leader line. If one cannot be placed, that is an error.
 */
import {
  boxInRings, bounds, contains, inRings, inside, interiorPoints, overlaps, segmentDistance, segmentHitsBox, segmentsCross,
  type Box, type Point, type Ring,
} from './geometry.ts';

export interface LabelRequest {
  id: string;
  /** The county the label names. */
  rings: Ring[];
  width: number;
  height: number;
}

export interface PlacedLabel {
  id: string;
  box: Box;
  /** The point on the county, and where the leader line meets the label; null when the label sits on the county. */
  leader: { from: Point; to: Point } | null;
}

const GAP = 3;
const ANGLES = 48;
const MAX_REACH = 330;
/** A leader line shorter than this is hidden by the label's halo, so the label would not point at anything. */
const MIN_REACH = 14;
/** How far a label may overhang its county on each side, tried in this order. */
const OVERHANG: [number, number][] = [[0, 0], [5, 2], [8, 4]];

interface Item extends LabelRequest {
  anchors: { point: Point; depth: number }[];
}

/** The point of the box edge nearest to `p`. */
const nearest = (b: Box, [x, y]: Point): Point => [Math.max(b.x, Math.min(x, b.x + b.width)), Math.max(b.y, Math.min(y, b.y + b.height))];

function onCounty(item: Item, placed: PlacedLabel[], others: Point[]): Box | null {
  for (const [ox, oy] of OVERHANG) {
    for (const { point } of item.anchors.slice(0, 80)) {
      const box = { x: point[0] - item.width / 2, y: point[1] - item.height / 2, width: item.width, height: item.height };
      if (!boxInRings(item.rings, { x: box.x + ox, y: box.y + oy, width: box.width - 2 * ox, height: box.height - 2 * oy })) continue;
      if (placed.some((p) => overlaps(p.box, box, GAP) || (p.leader !== null && segmentHitsBox(p.leader.from, p.leader.to, box)))) continue;
      if (others.some((p) => contains(box, p, GAP))) continue;
      return box;
    }
  }
  return null;
}

/** A drawn county with its bounding box, so most counties are ruled out without walking their boundaries. */
interface Land {
  rings: Ring[];
  extent: Box;
}

/** How much of a box covers drawn counties, 0 to 1. */
function covered(box: Box, land: readonly Land[]): number {
  let hit = 0;
  let all = 0;
  for (const fx of [0, 0.25, 0.5, 0.75, 1]) {
    for (const fy of [0, 0.5, 1]) {
      all++;
      const p: Point = [box.x + box.width * fx, box.y + box.height * fy];
      if (land.some((l) => contains(l.extent, p) && inRings(l.rings, p))) hit++;
    }
  }
  return hit / all;
}

function beside(item: Item, area: Box, placed: PlacedLabel[], others: Point[], land: readonly Land[], cover: number): PlacedLabel | null {
  let best: { cost: number; label: PlacedLabel } | null = null;
  for (const { point: from } of item.anchors.slice(0, 1)) {
    for (let reach = MIN_REACH; reach <= MAX_REACH; reach += 6) {
      // Longer leader lines cannot beat a placement already found.
      if (best !== null && reach >= best.cost) break;
      for (let a = 0; a < ANGLES; a++) {
        const angle = (2 * Math.PI * a) / ANGLES;
        const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
        // The box edge, not its middle, is `reach` away.
        const cx = from[0] + dx * (reach + item.width / 2);
        const cy = from[1] + dy * (reach + item.height / 2);
        const box = { x: cx - item.width / 2, y: cy - item.height / 2, width: item.width, height: item.height };
        if (!inside(area, box)) continue;
        if (placed.some((p) => overlaps(p.box, box, GAP))) continue;
        if (others.some((p) => contains(box, p, GAP))) continue;
        const to = nearest(box, from);
        if (placed.some((p) => segmentHitsBox(from, to, p.box))) continue;
        if (placed.some((p) => p.leader !== null && (segmentHitsBox(p.leader.from, p.leader.to, box) || segmentsCross(from, to, p.leader.from, p.leader.to)))) continue;
        if (others.some((p) => segmentDistance(p, from, to) < GAP)) continue;
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        if (best !== null && length >= best.cost) continue;
        const cost = length + cover * covered(box, land);
        if (best === null || cost < best.cost) best = { cost, label: { id: item.id, box, leader: { from, to } } };
      }
    }
  }
  return best?.label ?? null;
}

/**
 * Places every label inside `area`. `land` is every drawn county; `cover` is how much leader line (in units) it is
 * worth to keep a label entirely off them. Labels that fit on their county go first; the rest follow from the least
 * crowded, and the order is retried with a failed label first.
 */
export function placeLabels(requests: readonly LabelRequest[], area: Box, land: readonly Ring[][], cover: number): PlacedLabel[] {
  const items: Item[] = requests.map((r) => ({ ...r, anchors: interiorPoints(r.rings) }));
  const ground: Land[] = land.map((rings) => ({ rings, extent: bounds(rings) }));
  const anchor = (i: Item) => i.anchors[0]!.point;
  const crowding = (i: Item) => items.reduce((s, o) => s + (o === i ? 0 : 1 / (1 + Math.hypot(anchor(o)[0] - anchor(i)[0], anchor(o)[1] - anchor(i)[1]))), 0);
  // Counties with the least room are tried first on their own ground.
  const bySize = [...items].sort((a, b) => a.anchors[0]!.depth - b.anchors[0]!.depth || (a.id < b.id ? -1 : 1));
  let order = [...items].sort((a, b) => crowding(a) - crowding(b) || (a.id < b.id ? -1 : 1));

  for (let attempt = 0; attempt <= items.length; attempt++) {
    const placed: PlacedLabel[] = [];
    const waiting = new Set(items.map((i) => i.id));
    for (const item of bySize) {
      const box = onCounty(item, placed, items.filter((o) => o !== item && waiting.has(o.id)).map(anchor));
      if (box === null) continue;
      placed.push({ id: item.id, box, leader: null });
      waiting.delete(item.id);
    }
    let failed: Item | null = null;
    for (const item of order.filter((i) => waiting.has(i.id))) {
      const label = beside(item, area, placed, items.filter((o) => o !== item && waiting.has(o.id)).map(anchor), ground, cover);
      if (label === null) {
        failed = item;
        break;
      }
      placed.push(label);
      waiting.delete(item.id);
    }
    if (failed === null) return requests.map((r) => placed.find((p) => p.id === r.id)!);
    order = [failed, ...order.filter((i) => i !== failed)];
  }
  throw new Error(`Cannot place every label without overlap (${items.length} labels)`);
}
