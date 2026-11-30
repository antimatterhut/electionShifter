/**
 * Minimal reader for old Excel files (.xls: BIFF8 inside an OLE2 compound file) so the pipeline needs no
 * extra dependency. It reads cell text and numbers only. Anything it cannot read faithfully (encryption,
 * older BIFF versions) throws, so a value is never silently lost. Formulas also throw unless the caller asks
 * for the result Excel stored with each one; nothing is ever recalculated.
 */
export type Cell = string | number;
export interface Sheet {
  name: string;
  /** rows[r][c]; an empty cell is undefined. */
  rows: (Cell | undefined)[][];
}

const SIGNATURE = 'd0cf11e0a1b11ae1';
const END_OF_CHAIN = 0xfffffffe;

/** The bytes of one top-level stream in an OLE2 compound file. */
function readStream(b: Buffer, wanted: string): Buffer {
  if (b.subarray(0, 8).toString('hex') !== SIGNATURE) throw new Error('Not an .xls file (no OLE2 signature)');
  const size = 1 << b.readUInt16LE(0x1e);
  const miniSize = 1 << b.readUInt16LE(0x20);
  const sector = (n: number) => b.subarray((n + 1) * size, (n + 2) * size);
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) fatSectors.push(b.readUInt32LE(0x4c + i * 4));
  let difat = b.readUInt32LE(0x44);
  for (let i = 0; i < b.readUInt32LE(0x48); i++) {
    const s = sector(difat);
    for (let j = 0; j < size / 4 - 1; j++) fatSectors.push(s.readUInt32LE(j * 4));
    difat = s.readUInt32LE(size - 4);
  }
  const fat: number[] = [];
  for (const n of fatSectors.slice(0, b.readUInt32LE(0x2c))) {
    const s = sector(n);
    for (let j = 0; j < size / 4; j++) fat.push(s.readUInt32LE(j * 4));
  }
  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    for (let n = start; n !== END_OF_CHAIN; n = table[n]!) {
      if (n === undefined || n >= table.length || out.length > table.length) throw new Error('Broken sector chain in .xls file');
      out.push(n);
    }
    return out;
  };
  const read = (start: number) => Buffer.concat(chain(start, fat).map(sector));
  const dir = read(b.readUInt32LE(0x30));
  const entries = [];
  for (let p = 0; p + 128 <= dir.length; p += 128) {
    const len = dir.readUInt16LE(p + 64);
    entries.push({
      name: dir.toString('utf16le', p, p + Math.max(0, len - 2)),
      type: dir[p + 66]!,
      start: dir.readUInt32LE(p + 116),
      bytes: dir.readUInt32LE(p + 120),
    });
  }
  const hit = entries.find((e) => e.type === 2 && e.name === wanted);
  if (hit === undefined) throw new Error(`No "${wanted}" stream in .xls file`);
  if (hit.bytes >= b.readUInt32LE(0x38)) return read(hit.start).subarray(0, hit.bytes);
  // Small streams live in the mini stream, which is the root entry's own stream.
  const mini = read(entries[0]!.start);
  const miniFatRaw = b.readUInt32LE(0x40) === 0 ? Buffer.alloc(0) : read(b.readUInt32LE(0x3c));
  const miniFat: number[] = [];
  for (let j = 0; j + 4 <= miniFatRaw.length; j += 4) miniFat.push(miniFatRaw.readUInt32LE(j));
  return Buffer.concat(chain(hit.start, miniFat).map((n) => mini.subarray(n * miniSize, (n + 1) * miniSize))).subarray(0, hit.bytes);
}

const REC = {
  FORMULA: 0x0006, EOF: 0x000a, FILEPASS: 0x002f, CONTINUE: 0x003c, BOUNDSHEET: 0x0085, MULRK: 0x00bd,
  SST: 0x00fc, LABELSST: 0x00fd, NUMBER: 0x0203, LABEL: 0x0204, STRING: 0x0207, RK: 0x027e, BOF: 0x0809,
  ARRAY: 0x0221, TABLE: 0x0236, SHRFMLA: 0x04bc,
} as const;

interface Record_ {
  id: number;
  data: Buffer;
  offset: number;
}

function records(w: Buffer): Record_[] {
  const out: Record_[] = [];
  for (let p = 0; p + 4 <= w.length; ) {
    const id = w.readUInt16LE(p);
    const len = w.readUInt16LE(p + 2);
    out.push({ id, data: w.subarray(p + 4, p + 4 + len), offset: p });
    p += 4 + len;
  }
  return out;
}

/** The shared string table, whose strings may be split across CONTINUE records. */
function sharedStrings(chunks: Buffer[]): string[] {
  let chunk = 0;
  let p = 8;
  const next = () => {
    chunk++;
    p = 0;
    if (chunk >= chunks.length) throw new Error('Shared string table is truncated');
  };
  const bytes = (n: number): Buffer => {
    const parts: Buffer[] = [];
    while (n > 0) {
      if (p >= chunks[chunk]!.length) next();
      const take = chunks[chunk]!.subarray(p, p + n);
      parts.push(take);
      p += take.length;
      n -= take.length;
    }
    return Buffer.concat(parts);
  };
  const count = chunks[0]!.readUInt32LE(4);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    if (p >= chunks[chunk]!.length) next();
    let left = bytes(2).readUInt16LE(0);
    const flags = bytes(1)[0]!;
    let wide = (flags & 1) !== 0;
    const runs = (flags & 8) !== 0 ? bytes(2).readUInt16LE(0) : 0;
    const ext = (flags & 4) !== 0 ? bytes(4).readUInt32LE(0) : 0;
    let s = '';
    while (left > 0) {
      if (p >= chunks[chunk]!.length) {
        // Character data that crosses into a CONTINUE record restarts with a new width flag.
        next();
        wide = (bytes(1)[0]! & 1) !== 0;
      }
      const width = wide ? 2 : 1;
      const n = Math.min(left, Math.floor((chunks[chunk]!.length - p) / width));
      if (n === 0) throw new Error('Shared string character split across records');
      s += bytes(n * width).toString(wide ? 'utf16le' : 'latin1');
      left -= n;
    }
    bytes(runs * 4 + ext);
    out.push(s);
  }
  return out;
}

/** An RK value packs a 30-bit integer or the top bits of a double, optionally divided by 100. */
function rk(v: number): number {
  let n: number;
  if ((v & 2) !== 0) n = v >> 2;
  else {
    const t = Buffer.alloc(8);
    t.writeInt32LE(v & ~3, 4);
    n = t.readDoubleLE(0);
  }
  return (v & 1) !== 0 ? n / 100 : n;
}

/** The text of a STRING or LABEL record body: a 16-bit length, a width flag, then the characters. */
function shortText(data: Buffer, at: number, name: string): string {
  const width = (data[at + 2]! & 1) !== 0 ? 2 : 1;
  const end = at + 3 + data.readUInt16LE(at) * width;
  if (end > data.length) throw new Error(`Sheet "${name}": text is split across records, which is not supported`);
  return data.toString(width === 2 ? 'utf16le' : 'latin1', at + 3, end);
}

/** The stored result of the formula record at `recs[i]`. A text result is in the STRING record that follows. */
function formulaResult(recs: Record_[], i: number, name: string): Cell {
  const { data } = recs[i]!;
  if (data.readUInt16LE(12) !== 0xffff) return data.readDoubleLE(6);
  const kind = data[6]!;
  if (kind === 3) return '';
  if (kind !== 0) throw new Error(`Sheet "${name}": a formula's result is a boolean or error value`);
  let next = i + 1;
  const between: number[] = [REC.SHRFMLA, REC.ARRAY, REC.TABLE];
  while (between.includes(recs[next]?.id ?? -1)) next++;
  if (recs[next]?.id !== REC.STRING) throw new Error(`Sheet "${name}": a formula's text result is missing`);
  return shortText(recs[next]!.data, 0, name);
}

export function readXls(buf: Uint8Array, options: { formulaResults?: boolean } = {}): Sheet[] {
  const recs = records(readStream(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength), 'Workbook'));
  if (recs[0]?.id !== REC.BOF || recs[0].data.readUInt16LE(0) !== 0x0600) throw new Error('Only BIFF8 .xls files are supported');
  const bounds: { name: string; offset: number }[] = [];
  let strings: string[] = [];
  for (let i = 0; i < recs.length && recs[i]!.id !== REC.EOF; i++) {
    const { id, data } = recs[i]!;
    if (id === REC.FILEPASS) throw new Error('Encrypted .xls files are not supported');
    if (id === REC.BOUNDSHEET) {
      const wide = (data[7]! & 1) !== 0;
      bounds.push({ offset: data.readUInt32LE(0), name: data.toString(wide ? 'utf16le' : 'latin1', 8, 8 + data[6]! * (wide ? 2 : 1)) });
    } else if (id === REC.SST) {
      const chunks = [data];
      while (recs[i + 1]?.id === REC.CONTINUE) chunks.push(recs[++i]!.data);
      strings = sharedStrings(chunks);
    }
  }
  const at = new Map(recs.map((r, i) => [r.offset, i]));
  return bounds.map(({ name, offset }) => {
    const rows: (Cell | undefined)[][] = [];
    const set = (r: number, c: number, v: Cell) => {
      while (rows.length <= r) rows.push([]);
      rows[r]![c] = v;
    };
    const start = at.get(offset);
    if (start === undefined || recs[start]!.id !== REC.BOF) throw new Error(`Sheet "${name}" not found in .xls file`);
    let i = start + 1;
    for (; i < recs.length && recs[i]!.id !== REC.EOF; i++) {
      const { id, data } = recs[i]!;
      if (id === REC.BOF) throw new Error(`Sheet "${name}" holds an embedded object, which is not supported`);
      if (id === REC.FORMULA) {
        if (options.formulaResults !== true) throw new Error(`Sheet "${name}" holds a formula, which is not supported`);
        set(data.readUInt16LE(0), data.readUInt16LE(2), formulaResult(recs, i, name));
        continue;
      }
      if (id !== REC.LABELSST && id !== REC.NUMBER && id !== REC.RK && id !== REC.MULRK && id !== REC.LABEL) continue;
      const r = data.readUInt16LE(0);
      const c = data.readUInt16LE(2);
      if (id === REC.LABELSST) {
        const s = strings[data.readUInt32LE(6)];
        if (s === undefined) throw new Error(`Sheet "${name}": string index out of range`);
        set(r, c, s);
      } else if (id === REC.NUMBER) set(r, c, data.readDoubleLE(6));
      else if (id === REC.RK) set(r, c, rk(data.readInt32LE(6)));
      else if (id === REC.MULRK) {
        for (let p = 4, col = c; p + 6 <= data.length - 2; p += 6, col++) set(r, col, rk(data.readInt32LE(p + 2)));
      } else set(r, c, data.toString((data[8]! & 1) !== 0 ? 'utf16le' : 'latin1', 9, 9 + data.readUInt16LE(6) * ((data[8]! & 1) !== 0 ? 2 : 1)));
    }
    if (recs[i]?.id !== REC.EOF) throw new Error(`Sheet "${name}" is truncated`);
    return { name, rows };
  });
}
