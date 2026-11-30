/** One look for every image of the series: size, type, colors and the fixed point scale. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { colorFor, PARTISAN_8 } from '../../../src/domain/scales.ts';
import { readFont, type Font } from '../../lib/font.ts';

/** Logical width; the PNG is drawn at SCALE times this. */
export const WIDTH = 800;
export const SCALE = 2;
export const MARGIN = 32;

export const INK = '#1a1a1a';
export const INK_2 = '#454545';
export const PAPER = '#ffffff';
export const COUNTY_LINE = '#ffffff';
export const STATE_LINE = '#6f6f6f';
export const REGION_LINE = '#111111';

export const SIZE = { title: 28, subtitle: 16, legend: 13, label: 13, note: 13, footer: 12 } as const;

/**
 * Bin edges in points for every swing and trend map of the series, symmetric around zero. The web app's edges end
 * 15, 25, 40, 60; across the series' pairs almost no county passes 40, so the upper bins are 15, 20, 30, 40.
 */
export const POINT_EDGES = [1, 3, 6, 10, 15, 20, 30, 40] as const;
export const pointColor = (v: number): string => colorFor(v, POINT_EDGES, PARTISAN_8);

export const FONT_FAMILY = 'SeriesSans';
export type Weight = 400 | 600;
const FILES: Record<Weight, string> = { 400: 'SourceSans3-Regular', 600: 'SourceSans3-Semibold' };

export interface Fonts {
  width(text: string, size: number, weight?: Weight): number;
  ascent: number;
  descent: number;
  /** @font-face rules with the font files inside, so an SVG draws the same anywhere. */
  css: string;
}

export function loadFonts(root: string): Fonts {
  const file = (name: string) => readFileSync(join(root, 'assets/fonts', name));
  const metrics = new Map<Weight, Font>();
  let css = '';
  for (const weight of [400, 600] as const) {
    metrics.set(weight, readFont(file(`${FILES[weight]}.ttf`)));
    const data = file(`${FILES[weight]}.ttf.woff2`).toString('base64');
    css += `@font-face{font-family:'${FONT_FAMILY}';font-weight:${weight};src:url(data:font/woff2;base64,${data}) format('woff2')}`;
  }
  // Widths are measured without kerning or ligatures, so both are off in the drawing.
  css += `text{font-family:'${FONT_FAMILY}';font-kerning:none;font-variant-ligatures:none}`;
  return {
    width: (text, size, weight = 400) => metrics.get(weight)!.width(text, size),
    ascent: metrics.get(400)!.ascent,
    descent: metrics.get(400)!.descent,
    css,
  };
}
