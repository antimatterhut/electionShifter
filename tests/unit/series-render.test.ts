import { describe, expect, it } from 'vitest';
import { boxInRings, inRings, overlaps, segmentsCross, type Box, type Ring } from '../../pipeline/series/render/geometry.ts';
import { placeLabels } from '../../pipeline/series/render/labels.ts';
import { wrap } from '../../pipeline/series/render/layout.ts';
import { pointLegend } from '../../pipeline/series/render/legend.ts';
import { loadFonts, pointColor, POINT_EDGES } from '../../pipeline/series/render/theme.ts';
import { sided } from '../../pipeline/series/build.ts';
import { BLUE_RAMP, NEUTRAL_COLOR, RED_RAMP } from '../../src/domain/scales.ts';

const fonts = loadFonts(process.cwd());
const square = (x: number, y: number, size: number): Ring[] => [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]];

describe('font widths', () => {
  it('adds the advance widths of the characters, scaled to the size', () => {
    const a = fonts.width('A', 100);
    expect(a).toBeGreaterThan(40);
    expect(a).toBeLessThan(80);
    expect(fonts.width('AAAA', 100)).toBeCloseTo(4 * a, 8);
    expect(fonts.width('A', 50)).toBeCloseTo(a / 2, 8);
    expect(fonts.width('', 13)).toBe(0);
  });

  it('measures the semibold weight separately', () => {
    expect(fonts.width('Washington', 13, 600)).toBeGreaterThan(fonts.width('Washington', 13, 400));
  });

  it('covers accented letters and arrows, and refuses a character the font lacks', () => {
    expect(fonts.width('Á → ←', 13)).toBeGreaterThan(0);
    expect(() => fonts.width('ሀ', 13)).toThrow(/no "/);
  });

  it('wraps by measured width, and refuses a word wider than the line', () => {
    const width = fonts.width('one two', 12);
    expect(wrap(fonts, 'one two three', 12, width)).toEqual(['one two', 'three']);
    expect(() => wrap(fonts, 'unbreakable', 12, 5)).toThrow(/does not fit/);
  });
});

describe('point scale', () => {
  it('uses the series edges, neutral in the middle, the same distance either side', () => {
    expect([...POINT_EDGES]).toEqual([1, 3, 6, 10, 15, 20, 30, 40]);
    expect(pointColor(0.9)).toBe(NEUTRAL_COLOR);
    expect(pointColor(-0.9)).toBe(NEUTRAL_COLOR);
    expect(pointColor(1)).toBe(BLUE_RAMP[0]);
    expect(pointColor(12)).toBe(BLUE_RAMP[3]);
    expect(pointColor(-25)).toBe(RED_RAMP[5]);
    expect(pointColor(75)).toBe(BLUE_RAMP[7]);
  });

  it('draws 17 bins with each edge value on both sides', () => {
    const { svg } = pointLegend(fonts, 0);
    expect(svg.match(/data-bin=/g)).toHaveLength(17);
    const edges = [...svg.matchAll(/data-edge="(-?\d+)"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
    expect(edges).toEqual([...POINT_EDGES.map((e) => -e), ...POINT_EDGES].sort((a, b) => a - b));
    expect(svg).toContain('Swung toward R');
    expect(svg).toContain('points');
  });

  it('writes a change as its side and size', () => {
    expect([sided(4.56), sided(-3), sided(0.04), sided(-0.04)]).toEqual(['D+4.6', 'R+3.0', '0.0', '0.0']);
  });
});

describe('plane geometry', () => {
  const holed: Ring[] = [...square(0, 0, 10), ...square(4, 4, 2)];

  it('treats a hole as outside', () => {
    expect(inRings(holed, [1, 1])).toBe(true);
    expect(inRings(holed, [5, 5])).toBe(false);
    expect(inRings(holed, [11, 5])).toBe(false);
  });

  it('requires a whole box inside, holes included', () => {
    expect(boxInRings(holed, { x: 1, y: 1, width: 2, height: 2 })).toBe(true);
    expect(boxInRings(holed, { x: 3, y: 3, width: 4, height: 4 })).toBe(false);
    expect(boxInRings(holed, { x: 8, y: 1, width: 4, height: 2 })).toBe(false);
  });

  it('knows crossing segments from separate ones', () => {
    expect(segmentsCross([0, 0], [10, 10], [0, 10], [10, 0])).toBe(true);
    expect(segmentsCross([0, 0], [10, 0], [0, 1], [10, 1])).toBe(false);
  });
});

describe('label placement', () => {
  const area: Box = { x: 0, y: 0, width: 400, height: 400 };
  const request = (id: string, rings: Ring[]) => ({ id, rings, width: 50, height: 28 });
  const land = square(100, 100, 200);

  it('puts a label on a county that has room, with no leader line', () => {
    const [p] = placeLabels([request('a', square(100, 100, 120))], area, [land], 100);
    expect(p!.leader).toBeNull();
    expect(p!.box.x).toBeGreaterThanOrEqual(100);
    expect(p!.box.x + p!.box.width).toBeLessThanOrEqual(220);
  });

  it('draws a leader line from a county that is too small, long enough to be seen', () => {
    const [p] = placeLabels([request('a', square(200, 200, 8))], area, [land], 100);
    expect(p!.leader).not.toBeNull();
    const { from, to } = p!.leader!;
    expect(from[0]).toBeGreaterThan(200);
    expect(from[0]).toBeLessThan(208);
    expect(Math.hypot(to[0] - from[0], to[1] - from[1])).toBeGreaterThanOrEqual(14);
  });

  it('keeps neighbouring small counties apart, with no crossing lines, the same way every time', () => {
    const requests = [0, 1, 2, 3, 4, 5].map((i) => request(`c${i}`, square(180 + (i % 3) * 12, 190 + Math.floor(i / 3) * 12, 9)));
    const placed = placeLabels(requests, area, [land], 100);
    expect(placed.map((p) => p.id)).toEqual(requests.map((r) => r.id));
    for (const [i, a] of placed.entries()) {
      expect(a.box.x).toBeGreaterThanOrEqual(0);
      expect(a.box.x + a.box.width).toBeLessThanOrEqual(400);
      for (const b of placed.slice(i + 1)) {
        expect(overlaps(a.box, b.box)).toBe(false);
        if (a.leader && b.leader) expect(segmentsCross(a.leader.from, a.leader.to, b.leader.from, b.leader.to)).toBe(false);
      }
    }
    expect(placeLabels(requests, area, [land], 100)).toEqual(placed);
  });

  it('goes farther to stay off the map when covering it costs more', () => {
    const small = [request('a', square(110, 200, 8))];
    const near = placeLabels(small, area, [land], 0)[0]!;
    const off = placeLabels(small, area, [land], 1000)[0]!;
    expect(off.box.x + off.box.width).toBeLessThanOrEqual(100);
    const length = (p: typeof near) => Math.hypot(p.leader!.to[0] - p.leader!.from[0], p.leader!.to[1] - p.leader!.from[1]);
    expect(length(off)).toBeGreaterThanOrEqual(length(near));
  });

  it('is an error, not an overlap, when a label cannot be placed', () => {
    const cramped: Box = { x: 0, y: 0, width: 60, height: 40 };
    const requests = [request('a', square(5, 5, 8)), request('b', square(40, 20, 8))];
    expect(() => placeLabels(requests, cramped, [], 100)).toThrow(/Cannot place every label/);
  });
});
