/**
 * Minimal reader for .xlsx files (cell text and numbers only) so the pipeline needs no extra dependency.
 * It reads the files state election offices export: no dates, styles or formula evaluation. A cell kind it
 * does not know throws.
 */
import { readZip } from './zip.ts';
import type { Cell, Sheet } from './xls.ts';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x?[0-9A-Fa-f]+|\w+);/g, (all, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(Number(e.slice(1)));
    const v = ENTITIES[e];
    if (v === undefined) throw new Error(`Unknown XML entity ${all}`);
    return v;
  });
}

/** Elements by local name, with or without a namespace prefix, in document order. */
function elements(xml: string, name: string): { attrs: string; body: string }[] {
  const re = new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, 'g');
  return [...xml.matchAll(re)].map((m) => ({ attrs: m[1]!, body: m[2] ?? '' }));
}

const attr = (attrs: string, name: string): string | undefined => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];

/** The text of a string item: every <t> run joined. */
const text = (body: string) => elements(body, 't').map((t) => decode(t.body)).join('');

function column(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)![0]) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

/** With `only`, a sheet whose name it rejects is neither parsed nor returned (a large workbook is slow otherwise). */
export function readXlsx(buf: Uint8Array, only: (name: string) => boolean = () => true): Sheet[] {
  const files = new Map(readZip(buf).map((e) => [e.name, e.data.toString('utf8')]));
  const need = (name: string) => {
    const f = files.get(name);
    if (f === undefined) throw new Error(`Not an .xlsx file: ${name} is missing`);
    return f;
  };
  const shared = elements(files.get('xl/sharedStrings.xml') ?? '', 'si').map((s) => text(s.body));
  const targets = new Map(
    elements(need('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [attr(r.attrs, 'Id')!, attr(r.attrs, 'Target')!]),
  );
  const listed = elements(need('xl/workbook.xml'), 'sheet').map((s) => ({ attrs: s.attrs, name: decode(attr(s.attrs, 'name')!) }));
  return listed.filter((s) => only(s.name)).map((s) => {
    const name = s.name;
    const target = targets.get(attr(s.attrs, 'r:id')!);
    if (target === undefined) throw new Error(`Sheet "${name}" has no file`);
    const xml = need(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    const rows: (Cell | undefined)[][] = [];
    for (const c of elements(xml, 'c')) {
      const ref = attr(c.attrs, 'r');
      if (ref === undefined) throw new Error(`Sheet "${name}": a cell has no reference`);
      const kind = attr(c.attrs, 't') ?? 'n';
      const raw = elements(c.body, 'v')[0]?.body;
      let value: Cell | undefined;
      if (kind === 'inlineStr') value = text(c.body);
      else if (raw === undefined) continue;
      else if (kind === 's') {
        value = shared[Number(raw)];
        if (value === undefined) throw new Error(`Sheet "${name}": string index out of range at ${ref}`);
      } else if (kind === 'str') value = decode(raw);
      else if (kind === 'n') {
        value = Number(raw);
        if (!Number.isFinite(value)) throw new Error(`Sheet "${name}": bad number at ${ref}`);
      } else throw new Error(`Sheet "${name}": unsupported cell type "${kind}" at ${ref}`);
      const r = Number(ref.replace(/^[A-Z]+/, '')) - 1;
      while (rows.length <= r) rows.push([]);
      rows[r]![column(ref)] = value;
    }
    return { name, rows };
  });
}
