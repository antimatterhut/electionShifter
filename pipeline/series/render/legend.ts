/** The diverging point legend: one box per bin from Republican to Democratic, with the edge values under it. */
import { binColor, PARTISAN_8 } from '../../../src/domain/scales.ts';
import { tag, text } from './svg.ts';
import { INK_2, POINT_EDGES, SIZE, WIDTH, type Fonts } from './theme.ts';

const CELL = 36;
const BOX = 14;

export interface Block {
  svg: string;
  height: number;
}

export function pointLegend(fonts: Fonts, top: number, towardLabel = { neg: 'Swung toward R', pos: 'Swung toward D' }, unit = 'points'): Block {
  const n = POINT_EDGES.length;
  const cells = 2 * n + 1;
  const left = (WIDTH - cells * CELL) / 2;
  const right = left + cells * CELL;
  const heading = top + SIZE.legend;
  const boxes = heading + 7;
  const ticks = boxes + BOX + SIZE.legend + 3;
  let svg = text(left, heading, `← ${towardLabel.neg}`, SIZE.legend, { weight: 600, fill: PARTISAN_8.neg[4]! });
  svg += text(right, heading, `${towardLabel.pos} →`, SIZE.legend, { weight: 600, fill: PARTISAN_8.pos[4]!, 'text-anchor': 'end' });
  svg += text(WIDTH / 2, heading, unit, SIZE.legend, { fill: INK_2, 'text-anchor': 'middle' });
  for (let i = -n; i <= n; i++) {
    svg += tag('rect', { x: left + (i + n) * CELL, y: boxes, width: CELL, height: BOX, fill: binColor(i, PARTISAN_8), stroke: '#8a8a8a', 'stroke-width': 0.5, 'data-bin': i });
  }
  // An edge value sits on the line between the two bins it separates.
  for (let k = 0; k < n; k++) {
    for (const side of [-1, 1]) {
      const line = side < 0 ? n - k : n + 1 + k;
      svg += text(left + line * CELL, ticks, String(POINT_EDGES[k]), SIZE.legend, { fill: INK_2, 'text-anchor': 'middle', 'data-edge': side * POINT_EDGES[k]! });
    }
  }
  // Fails loudly if a font or size change makes neighbouring values collide.
  const widest = Math.max(...POINT_EDGES.map((e) => fonts.width(String(e), SIZE.legend)));
  if (widest + 4 > CELL) throw new Error('Legend values do not fit their cells');
  return { svg: tag('g', { 'data-role': 'legend' }, svg), height: ticks + 4 - top };
}
