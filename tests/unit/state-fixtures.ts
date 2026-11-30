/** Builds small real .xls (BIFF8 in an OLE2 compound file) and .xlsx files for the reader tests. */

type Value = string | number | undefined;

const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const record = (id: number, ...parts: Buffer[]) => {
  const data = Buffer.concat(parts);
  return Buffer.concat([u16(id), u16(data.length), data]);
};
const bof = (type: number) => record(0x0809, u16(0x0600), u16(type), Buffer.alloc(12));

export interface XlsOptions {
  /** Keep the stream under 4096 bytes so it is stored in the mini stream. */
  small?: boolean;
  /** Split the first shared string after this many characters, continuing in 16-bit characters. */
  splitFirstStringAt?: number;
  /** Write integer rows as one MULRK record. */
  mulrk?: boolean;
  /** Add a formula record. */
  formula?: boolean;
  /** Formula cells with a stored result: a number, text (followed by its STRING record), or a boolean or error code. */
  formulas?: { r: number; c: number; result: number | string | { special: 1 | 2 } }[];
}

/** A FORMULA record. Its 8 result bytes are a double, or a type byte and 0xffff for a result that is not a number. */
function formulaRecords(f: NonNullable<XlsOptions['formulas']>[number]): Buffer[] {
  const result = Buffer.alloc(8);
  const out: Buffer[] = [];
  if (typeof f.result === 'number') result.writeDoubleLE(f.result);
  else {
    result.writeUInt16LE(0xffff, 6);
    if (typeof f.result === 'object') result[0] = f.result.special;
    else if (f.result === '') result[0] = 3;
  }
  out.push(record(0x0006, u16(f.r), u16(f.c), u16(0), result, Buffer.alloc(6)));
  if (typeof f.result === 'string' && f.result !== '') {
    out.push(record(0x0207, u16(f.result.length), Buffer.from([0]), Buffer.from(f.result, 'latin1')));
  }
  return out;
}

function workbookStream(sheet: string, rows: Value[][], o: XlsOptions): Buffer {
  const strings: string[] = [];
  const cells: Buffer[] = [];
  rows.forEach((row, r) => {
    if (o.mulrk) {
      cells.push(record(0x00bd, u16(r), u16(0), ...row.flatMap((v) => [u16(0), u32(((v as number) << 2) | 2)]), u16(row.length - 1)));
      return;
    }
    row.forEach((v, c) => {
      const head = [u16(r), u16(c), u16(0)];
      if (typeof v === 'string') {
        if (!strings.includes(v)) strings.push(v);
        cells.push(record(0x00fd, ...head, u32(strings.indexOf(v))));
      } else if (typeof v === 'number' && Number.isInteger(v)) cells.push(record(0x027e, ...head, u32((v << 2) | 2)));
      else if (typeof v === 'number') {
        const d = Buffer.alloc(8);
        d.writeDoubleLE(v);
        cells.push(record(0x0203, ...head, d));
      }
    });
  });
  if (o.formula) cells.push(record(0x0006, Buffer.alloc(20)));
  for (const f of o.formulas ?? []) cells.push(...formulaRecords(f));

  const encode = (s: string) => {
    const wide = [...s].some((ch) => ch.charCodeAt(0) > 255);
    return Buffer.concat([u16(s.length), Buffer.from([wide ? 1 : 0]), Buffer.from(s, wide ? 'utf16le' : 'latin1')]);
  };
  let sst: Buffer[];
  const split = o.splitFirstStringAt;
  if (split === undefined) sst = [record(0x00fc, u32(strings.length), u32(strings.length), ...strings.map(encode))];
  else {
    const [first, ...rest] = strings;
    sst = [
      record(0x00fc, u32(strings.length), u32(strings.length), u16(first!.length), Buffer.from([0]), Buffer.from(first!.slice(0, split), 'latin1')),
      record(0x003c, Buffer.from([1]), Buffer.from(first!.slice(split), 'utf16le'), ...rest.map(encode)),
    ];
  }

  const name = Buffer.from(sheet, 'latin1');
  const bound = (offset: number) => record(0x0085, u32(offset), Buffer.from([0, 0, name.length, 0]), name);
  const globals = (offset: number) => Buffer.concat([bof(5), bound(offset), ...sst, record(0x000a)]);
  const start = globals(0).length;
  return Buffer.concat([globals(start), bof(0x10), ...cells, record(0x000a)]);
}

const END = 0xfffffffe;
const FREE = 0xffffffff;
const SECTOR = 512;

function dirEntry(name: string, type: number, start: number, bytes: number): Buffer {
  const e = Buffer.alloc(128);
  e.write(name, 0, 'utf16le');
  e.writeUInt16LE((name.length + 1) * 2, 64);
  e[66] = type;
  e.writeUInt32LE(start, 116);
  e.writeUInt32LE(bytes, 120);
  return e;
}

const padTo = (b: Buffer, size: number) => Buffer.concat([b, Buffer.alloc((size - (b.length % size)) % size)]);
const table = (entries: number[]) => Buffer.concat(Array.from({ length: SECTOR / 4 }, (_, i) => u32(entries[i] ?? FREE)));

/** Sector 0 is the allocation table, sector 1 the directory, then (for a small stream) the mini table, then data. */
export function xlsFile(sheet: string, rows: Value[][], o: XlsOptions = {}): Buffer {
  let stream = workbookStream(sheet, rows, o);
  if (!o.small && stream.length < 4096) stream = Buffer.concat([stream, Buffer.alloc(4096 - stream.length)]);
  if (o.small && stream.length >= 4096) throw new Error('fixture too large for the mini stream');
  const data = padTo(stream, SECTOR);
  const first = o.small ? 3 : 2;
  const count = data.length / SECTOR;
  const fat = [0xfffffffd, END, ...(o.small ? [END] : [])];
  for (let i = 0; i < count; i++) fat.push(i === count - 1 ? END : first + i + 1);
  const mini: number[] = [];
  const miniCount = Math.ceil(stream.length / 64);
  for (let i = 0; i < miniCount; i++) mini.push(i === miniCount - 1 ? END : i + 1);

  const header = Buffer.alloc(SECTOR);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(header);
  header.writeUInt16LE(9, 0x1e);
  header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(1, 0x2c);
  header.writeUInt32LE(1, 0x30);
  header.writeUInt32LE(4096, 0x38);
  header.writeUInt32LE(o.small ? 2 : END, 0x3c);
  header.writeUInt32LE(o.small ? 1 : 0, 0x40);
  header.writeUInt32LE(END, 0x44);
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i === 0 ? 0 : FREE, 0x4c + i * 4);
  const root = dirEntry('Root Entry', 5, o.small ? first : END, o.small ? data.length : 0);
  const book = dirEntry('Workbook', 2, o.small ? 0 : first, stream.length);
  return Buffer.concat([header, table(fat), padTo(Buffer.concat([root, book]), SECTOR), ...(o.small ? [table(mini)] : []), data]);
}

/** A zip of stored entries (no compression), enough for the zip reader. */
function zip(files: [string, string][]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name);
    const d = Buffer.from(text);
    const head = Buffer.concat([u32(0x04034b50), Buffer.alloc(14), u32(d.length), u32(d.length), u16(n.length), u16(0), n]);
    local.push(head, d);
    central.push(Buffer.concat([u32(0x02014b50), Buffer.alloc(16), u32(d.length), u32(d.length), u16(n.length), Buffer.alloc(12), u32(offset), n]));
    offset += head.length + d.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.concat([u32(0x06054b50), Buffer.alloc(4), u16(files.length), u16(files.length), u32(dir.length), u32(offset), u16(0)]);
  return Buffer.concat([...local, dir, end]);
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function xlsxFile(sheets: { name: string; rows: Value[][] }[], o: { broken?: boolean } = {}): Buffer {
  if (o.broken) return zip([['hello.txt', 'hi']]);
  const strings: string[] = [];
  const files: [string, string][] = sheets.map((s, i) => {
    const rows = s.rows.map((row, r) => {
      const cells = row.map((v, c) => {
        const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
        if (v === undefined) return `<x:c r="${ref}" s="1" />`;
        if (typeof v === 'number') return `<x:c r="${ref}" s="1"><x:v>${v}</x:v></x:c>`;
        if (!strings.includes(v)) strings.push(v);
        return `<x:c r="${ref}" t="s"><x:v>${strings.indexOf(v)}</x:v></x:c>`;
      });
      return `<x:row r="${r + 1}">${cells.join('')}</x:row>`;
    });
    return [`xl/worksheets/sheet${i + 1}.xml`, `<x:worksheet><x:cols><x:col min="1" /></x:cols><x:sheetData>${rows.join('')}</x:sheetData></x:worksheet>`];
  });
  files.push(['xl/sharedStrings.xml', `<x:sst>${strings.map((s) => `<x:si><x:t>${xml(s)}</x:t></x:si>`).join('')}</x:sst>`]);
  files.push(['xl/workbook.xml', `<x:workbook><x:sheets>${sheets.map((s, i) => `<x:sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}" />`).join('')}</x:sheets></x:workbook>`]);
  files.push(['xl/_rels/workbook.xml.rels', `<Relationships>${sheets.map((_, i) => `<Relationship Type="t" Target="/xl/worksheets/sheet${i + 1}.xml" Id="rId${i + 1}" />`).join('')}</Relationships>`]);
  return zip(files);
}
