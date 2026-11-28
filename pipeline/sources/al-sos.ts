import type { Crosswalk } from '../crosswalk.ts';
import { AL_EXPORT } from '../fetch/states-2026.ts';
import { readXls } from '../lib/xls.ts';
import { readXlsx } from '../lib/xlsx.ts';
import { readZip } from '../lib/zip.ts';
import type { AdapterResult, RaceMapRow, Row } from '../types.ts';
import { clean, count, once, row, stateRow, type ReadFile } from './state-common.ts';

const MEMBER = /^2026_GENERAL_ELECTION-(.+)\.xls$/;
/** Lines of a contest that are not votes for anyone. */
const NOT_VOTES = new Set(['OVER VOTES', 'UNDER VOTES']);

export interface AlFiles {
  /** County label (from the file name) -> that county's sheet rows. */
  counties: { label: string; rows: unknown[][] }[];
  /** Rows of the election-night export, header first. */
  exportRows: unknown[][];
}

const cache = new WeakMap<Buffer, AlFiles['counties']>();
const exportCache = new WeakMap<Buffer, unknown[][]>();

export function alFiles(zip: Buffer, exportXlsx: Buffer): AlFiles {
  let counties = cache.get(zip);
  if (counties === undefined) {
    counties = readZip(zip).map((e) => {
      const hit = MEMBER.exec(e.name);
      if (hit === null) throw new Error(`Unexpected file in the Alabama zip: ${e.name}`);
      const tabs = readXls(e.data);
      if (tabs.length !== 1) throw new Error(`${e.name}: expected one sheet, found ${tabs.length}`);
      return { label: hit[1]!.replace(/_/g, ' '), rows: tabs[0]!.rows };
    });
    cache.set(zip, counties);
  }
  let exportRows = exportCache.get(exportXlsx);
  if (exportRows === undefined) {
    const sheet = readXlsx(exportXlsx).find((s) => s.name === 'AllResults');
    if (sheet === undefined) throw new Error('The Alabama export has no AllResults sheet');
    exportRows = sheet.rows;
    exportCache.set(exportXlsx, exportRows);
  }
  return { counties, exportRows };
}

function expectHeader(header: unknown[], wanted: string[], what: string): void {
  const got = wanted.map((_, i) => clean(header[i]));
  if (got.join('|') !== wanted.join('|')) throw new Error(`${what}: unexpected header ${got.join(', ')}`);
}

/**
 * Alabama: county totals are the sum of every precinct column in the county's spreadsheet (the county is named by the
 * file). `statewide` is the Secretary of State's election-night export for the same contest, summed over counties.
 */
export function alRows(files: AlFiles, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const { label, rows: sheet } of files.counties) {
    expectHeader(sheet[0] ?? [], ['Contest Title', 'Party', 'Candidate'], label);
    const width = sheet[0]!.length;
    const unit = xw.resolve(m.source_id, m.state_po, label);
    for (const r of sheet.slice(1)) {
      if (clean(r[0]) !== m.source_contest) continue;
      const name = clean(r[2]);
      if (NOT_VOTES.has(name.toUpperCase())) continue;
      once(seen, `${unit}|${name}`, `${label} ${m.source_contest} ${name}`);
      let total: number | null = 0;
      for (let c = 3; c < width; c++) {
        const v = count(r[c], `${label} ${m.source_contest} ${name} ${clean(sheet[0]![c])}`);
        total = total === null || v === null ? null : total + v;
      }
      rows.push(row(m, unit, name, clean(r[1]), total));
    }
  }
  if (rows.length === 0) throw new Error(`${m.race_id}: no rows for contest "${m.source_contest}"`);

  const header = files.exportRows[0] ?? [];
  const col = (name: string) => {
    const i = header.findIndex((h) => clean(h) === name);
    if (i < 0) throw new Error(`Alabama export: no ${name} column`);
    return i;
  };
  const [contest, candidate, votes, party] = [col('Contest Title'), col('Candidate Name'), col('Votes'), col('Party Code')];
  const statewide = files.exportRows
    .slice(1)
    .filter((r) => clean(r[contest]) === m.source_contest)
    .map((r) => stateRow(m, clean(r[candidate]), clean(r[party]), count(r[votes], `export ${m.source_contest} ${clean(r[candidate])}`)));
  if (statewide.length === 0) throw new Error(`${m.race_id}: contest "${m.source_contest}" is not in the election-night export`);
  return { rows, statewide };
}

export function alAdapter(read: ReadFile, m: RaceMapRow, xw: Crosswalk): AdapterResult {
  return alRows(alFiles(read(m.source_file), read(AL_EXPORT)), m, xw);
}
