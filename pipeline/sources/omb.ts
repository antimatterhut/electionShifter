/** Reads the OMB core based statistical area delineation workbook: one row per county in a metro or micro area. */
import { readXlsx } from '../lib/xlsx.ts';

export interface MetroCounty {
  cbsa: string;
  title: string;
  metropolitan: boolean;
  fips: string;
}

export function parseDelineation(bytes: Uint8Array): MetroCounty[] {
  const rows = readXlsx(bytes)[0]?.rows ?? [];
  const at = rows.findIndex((r) => r?.includes('CBSA Code'));
  if (at < 0) throw new Error('Delineation file: header row not found');
  const head = rows[at]!;
  const column = (name: string) => {
    const c = head.indexOf(name);
    if (c < 0) throw new Error(`Delineation file: no "${name}" column`);
    return c;
  };
  const cbsa = column('CBSA Code');
  const title = column('CBSA Title');
  const kind = column('Metropolitan/Micropolitan Statistical Area');
  const state = column('FIPS State Code');
  const county = column('FIPS County Code');
  const code = (v: unknown, width: number) => String(v ?? '').padStart(width, '0');
  // Footnote rows after the table have no county code.
  return rows.slice(at + 1).filter((r) => /^\d+$/.test(String(r?.[county] ?? ''))).map((r) => ({
    cbsa: String(r[cbsa]),
    title: String(r[title]),
    metropolitan: String(r[kind]).startsWith('Metropolitan'),
    fips: code(r[state], 2) + code(r[county], 3),
  }));
}
