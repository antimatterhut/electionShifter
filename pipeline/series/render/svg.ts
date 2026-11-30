/** Small helpers for writing SVG as text. Numbers are rounded to two decimals so output is stable. */
import { INK, type Weight } from './theme.ts';

export const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const n = (v: number): string => String(Math.round(v * 100) / 100);

export type Attrs = Record<string, string | number | undefined>;

export function tag(name: string, attrs: Attrs, body?: string): string {
  const a = Object.entries(attrs)
    .filter((e): e is [string, string | number] => e[1] !== undefined)
    .map(([k, v]) => ` ${k}="${typeof v === 'number' ? n(v) : esc(v)}"`)
    .join('');
  return body === undefined ? `<${name}${a}/>` : `<${name}${a}>${body}</${name}>`;
}

export function text(x: number, y: number, content: string, size: number, o: Attrs & { weight?: Weight } = {}): string {
  const { weight = 400, ...rest } = o;
  return tag('text', { x, y, 'font-size': size, 'font-weight': weight, fill: INK, ...rest }, esc(content));
}
