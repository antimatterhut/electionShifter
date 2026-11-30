/** Plane geometry for label placement. Pure. */
export type Point = [number, number];
export type Ring = Point[];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const overlaps = (a: Box, b: Box, pad = 0): boolean =>
  a.x < b.x + b.width + pad && b.x < a.x + a.width + pad && a.y < b.y + b.height + pad && b.y < a.y + a.height + pad;

export const contains = (box: Box, [x, y]: Point, pad = 0): boolean =>
  x >= box.x - pad && x <= box.x + box.width + pad && y >= box.y - pad && y <= box.y + box.height + pad;

export const inside = (outer: Box, b: Box): boolean =>
  b.x >= outer.x && b.y >= outer.y && b.x + b.width <= outer.x + outer.width && b.y + b.height <= outer.y + outer.height;

/** Even-odd rule over every ring, so holes are outside. */
export function inRings(rings: readonly Ring[], [x, y]: Point): boolean {
  let hit = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[j]!;
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
  }
  return hit;
}

export function segmentDistance([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Whether two segments cross each other. */
export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

export function segmentHitsBox(a: Point, b: Point, box: Box): boolean {
  if (contains(box, a) || contains(box, b)) return true;
  const { x, y, width, height } = box;
  const c: Point[] = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  return c.some((p, i) => segmentsCross(a, b, p, c[(i + 1) % 4]!));
}

export function bounds(rings: readonly Ring[]): Box {
  const xs = rings.flatMap((r) => r.map((p) => p[0]));
  const ys = rings.flatMap((r) => r.map((p) => p[1]));
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * Interior points of a shape on a grid, best first: farthest from the boundary. The first is where a label or a
 * leader line's end sits.
 */
export function interiorPoints(rings: readonly Ring[], steps = 24): { point: Point; depth: number }[] {
  const b = bounds(rings);
  const out: { point: Point; depth: number }[] = [];
  for (let i = 1; i < steps; i++) {
    for (let j = 1; j < steps; j++) {
      const point: Point = [b.x + (b.width * i) / steps, b.y + (b.height * j) / steps];
      if (!inRings(rings, point)) continue;
      let depth = Infinity;
      for (const r of rings) for (let k = 1; k < r.length; k++) depth = Math.min(depth, segmentDistance(point, r[k - 1]!, r[k]!));
      out.push({ point, depth });
    }
  }
  if (out.length === 0) out.push({ point: [b.x + b.width / 2, b.y + b.height / 2], depth: 0 });
  return out.sort((a, c) => c.depth - a.depth || a.point[0] - c.point[0] || a.point[1] - c.point[1]);
}

/** Whether the whole box lies inside the shape. */
export function boxInRings(rings: readonly Ring[], box: Box): boolean {
  const { x, y, width, height } = box;
  for (const fx of [0, 0.25, 0.5, 0.75, 1]) {
    for (const fy of [0, 0.5, 1]) if (!inRings(rings, [x + width * fx, y + height * fy])) return false;
  }
  return !rings.some((r) => r.some((p) => contains(box, p)));
}
