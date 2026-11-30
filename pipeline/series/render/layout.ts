/** The frame shared by every image: title, subtitle, status badge, notes, source and status lines. */
import { tag, text } from './svg.ts';
import { FONT_FAMILY, INK_2, MARGIN, PAPER, SIZE, WIDTH, type Fonts, type Weight } from './theme.ts';
import type { Block } from './legend.ts';

export const CONTENT_WIDTH = WIDTH - 2 * MARGIN;

/** Greedy word wrap by measured width. A single word wider than the line is an error. */
export function wrap(fonts: Fonts, value: string, size: number, width: number, weight: Weight = 400): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const next = line === '' ? word : `${line} ${word}`;
    if (fonts.width(next, size, weight) <= width) line = next;
    else {
      if (line === '' || fonts.width(word, size, weight) > width) throw new Error(`Text does not fit ${width} wide: "${word}"`);
      lines.push(line);
      line = word;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

export interface Header {
  title: string;
  subtitle: string;
  unofficial: boolean;
}

const BADGE = 'UNOFFICIAL';

/** Title and one-line subtitle. An unofficial image carries a badge at the top right. */
export function header(fonts: Fonts, h: Header): Block {
  const badgeWidth = h.unofficial ? fonts.width(BADGE, SIZE.note, 600) + 16 : 0;
  let size: number = SIZE.title;
  while (fonts.width(h.title, size, 600) > CONTENT_WIDTH - (badgeWidth === 0 ? 0 : badgeWidth + 12)) {
    if (--size < 22) throw new Error(`Title too long: "${h.title}"`);
  }
  if (fonts.width(h.subtitle, SIZE.subtitle) > CONTENT_WIDTH) throw new Error(`Subtitle does not fit one line: "${h.subtitle}"`);
  const titleY = MARGIN + 22;
  let svg = text(MARGIN, titleY, h.title, size, { weight: 600, 'data-role': 'title' });
  svg += text(MARGIN, titleY + 26, h.subtitle, SIZE.subtitle, { fill: INK_2, 'data-role': 'subtitle' });
  if (h.unofficial) {
    const x = WIDTH - MARGIN - badgeWidth;
    svg += tag('g', { 'data-role': 'badge' },
      tag('rect', { x, y: MARGIN + 3, width: badgeWidth, height: 23, rx: 3, fill: '#ffe08a', stroke: '#7a5a00' }) +
      text(x + badgeWidth / 2, MARGIN + 19, BADGE, SIZE.note, { weight: 600, fill: '#4a3600', 'text-anchor': 'middle' }));
  }
  return { svg, height: titleY + 34 };
}

export interface Footer {
  /** Remarks a reader needs to read the image correctly. */
  notes: string[];
  source: string;
  status: string;
}

export function footer(fonts: Fonts, top: number, f: Footer): Block {
  let y = top;
  let svg = '';
  const paragraph = (value: string, size: number, role: string, fill: string) => {
    const lines = wrap(fonts, value, size, CONTENT_WIDTH);
    svg += tag('g', { 'data-role': role }, lines.map((l) => {
      y += size * 1.4;
      return text(MARGIN, y, l, size, { fill });
    }).join(''));
    y += 5;
  };
  for (const note of f.notes) paragraph(note, SIZE.note, 'note', '#1a1a1a');
  paragraph(f.source, SIZE.footer, 'source', INK_2);
  paragraph(f.status, SIZE.footer, 'status', INK_2);
  return { svg, height: y - top + MARGIN - 8 };
}

/** The whole image as a standalone SVG document. */
export function document(fonts: Fonts, height: number, body: string, title: string): string {
  const h = Math.ceil(height);
  return `<?xml version="1.0" encoding="UTF-8"?>\n` + tag('svg', { xmlns: 'http://www.w3.org/2000/svg', width: WIDTH, height: h, viewBox: `0 0 ${WIDTH} ${h}` },
    tag('title', {}, title.replace(/&/g, '&amp;').replace(/</g, '&lt;')) +
    `<style>${fonts.css}</style>` +
    tag('rect', { x: 0, y: 0, width: WIDTH, height: h, fill: PAPER }) +
    tag('g', { 'font-family': FONT_FAMILY }, body)) + '\n';
}
