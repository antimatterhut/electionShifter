/**
 * Minimal TrueType reader for text widths: enough to lay out labels from the real font without a dependency.
 * Kerning and ligatures are not applied, so the drawing must switch both off for widths to be exact.
 */
export interface Font {
  unitsPerEm: number;
  /** Height above and depth below the baseline, as fractions of the size. */
  ascent: number;
  descent: number;
  /** Width of `text` at `size`, in the same unit as the size. Throws on a character the font lacks. */
  width(text: string, size: number): number;
}

export function readFont(buf: Uint8Array): Font {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.readUInt32BE(0) !== 0x00010000) throw new Error('Not a TrueType font');
  const tables = new Map<string, number>();
  for (let i = 0; i < b.readUInt16BE(4); i++) {
    const p = 12 + i * 16;
    tables.set(b.toString('latin1', p, p + 4), b.readUInt32BE(p + 8));
  }
  const table = (tag: string) => {
    const at = tables.get(tag);
    if (at === undefined) throw new Error(`Font has no "${tag}" table`);
    return at;
  };
  const unitsPerEm = b.readUInt16BE(table('head') + 18);
  const hhea = table('hhea');
  const metrics = b.readUInt16BE(hhea + 34);
  const hmtx = table('hmtx');
  const advance = (glyph: number) => b.readUInt16BE(hmtx + Math.min(glyph, metrics - 1) * 4);

  const cmap = table('cmap');
  let sub: number | undefined;
  for (let i = 0; i < b.readUInt16BE(cmap + 2); i++) {
    const p = cmap + 4 + i * 8;
    const platform = b.readUInt16BE(p);
    const at = cmap + b.readUInt32BE(p + 4);
    // The Unicode (0) or Windows BMP (3, 1) table in format 4.
    if ((platform === 0 || (platform === 3 && b.readUInt16BE(p + 2) === 1)) && b.readUInt16BE(at) === 4) sub = at;
  }
  if (sub === undefined) throw new Error('Font has no format 4 character map');
  const segments = b.readUInt16BE(sub + 6) / 2;
  const ends = sub + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const offsets = deltas + segments * 2;
  const glyphOf = (code: number): number => {
    for (let i = 0; i < segments; i++) {
      if (code > b.readUInt16BE(ends + i * 2)) continue;
      const start = b.readUInt16BE(starts + i * 2);
      if (code < start) return 0;
      const delta = b.readUInt16BE(deltas + i * 2);
      const offset = b.readUInt16BE(offsets + i * 2);
      if (offset === 0) return (code + delta) & 0xffff;
      const g = b.readUInt16BE(offsets + i * 2 + offset + (code - start) * 2);
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };

  return {
    unitsPerEm,
    ascent: b.readInt16BE(hhea + 4) / unitsPerEm,
    descent: -b.readInt16BE(hhea + 6) / unitsPerEm,
    width(text, size) {
      let units = 0;
      for (const ch of text) {
        const glyph = glyphOf(ch.codePointAt(0)!);
        if (glyph === 0) throw new Error(`The font has no "${ch}" (U+${ch.codePointAt(0)!.toString(16)})`);
        units += advance(glyph);
      }
      return (units * size) / unitsPerEm;
    },
  };
}
