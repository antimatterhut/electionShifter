import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { afterAll, describe, expect, it } from 'vitest';
import { writeReference } from '../../pipeline/build.ts';
import { latestSnapshot } from '../../pipeline/lib/snapshot.ts';
import type { RaceMapRow, ReferenceRow } from '../../pipeline/types.ts';

const root = process.cwd();
const csv = <T>(path: string) => parse(readFileSync(path, 'utf8'), { columns: true, skip_empty_lines: true }) as T[];
const REFERENCE = 'data/reference/statewide_totals.csv';

describe('race_map dates', () => {
  it('every as_of and election date is an ISO date, so dates compare correctly as text', () => {
    const bad = csv<RaceMapRow>(join(root, 'data/overrides/race_map.csv'))
      .filter((m) => !/^\d{4}-\d{2}-\d{2}$/.test(m.as_of) || !/^\d{4}-\d{2}-\d{2}$/.test(m.election_date))
      .map((m) => `${m.race_id}: ${m.as_of}`);
    expect(bad).toEqual([]);
  });
});

describe('data:reference', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'es-ref-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  cpSync(join(root, 'data/overrides'), join(tmp, 'data/overrides'), { recursive: true });
  cpSync(join(root, 'data/reference'), join(tmp, 'data/reference'), { recursive: true });
  const medsl = latestSnapshot(join(root, 'data/raw'), 'medsl-2024');
  cpSync(medsl, join(tmp, 'data/raw/medsl-2024', medsl.split(/[\\/]/).pop()!), { recursive: true });

  it('regenerates the committed MEDSL rows byte for byte', () => {
    writeReference(tmp);
    expect(readFileSync(join(tmp, REFERENCE), 'utf8')).toBe(readFileSync(join(root, REFERENCE), 'utf8'));
  });

  it('keeps hand-entered totals: a race MEDSL does not cover, and an official total that replaces MEDSL', () => {
    const before = readFileSync(join(tmp, REFERENCE), 'utf8');
    const manual2026 = '2099-ZZ-governor-gen,TESTNAME,100,200,certified,https://example.gov/canvass.pdf,2026-12-10,Hand entered';
    const override2024 = '2024-TX-us-senate-gen,TESTNAME,300,400,certified,https://example.gov/2024.pdf,2026-12-10,Hand entered';
    // The official total replaces every MEDSL row of that race.
    const lines = before.trimEnd().split('\n').filter((l) => !l.startsWith('2024-TX-us-senate-gen,'));
    writeFileSync(join(tmp, REFERENCE), [...lines, manual2026, override2024].join('\n') + '\n');
    writeReference(tmp);
    const rows = csv<ReferenceRow>(join(tmp, REFERENCE));
    expect(rows.filter((r) => r.race_id === '2099-ZZ-governor-gen')).toHaveLength(1);
    const senate = rows.filter((r) => r.race_id === '2024-TX-us-senate-gen');
    expect(senate.map((r) => r.source_url)).toEqual(['https://example.gov/2024.pdf']);
    // Rows stay grouped and sorted by race, and a second run changes nothing.
    const ids = rows.map((r) => r.race_id);
    expect(ids).toEqual([...ids].sort());
    const once = readFileSync(join(tmp, REFERENCE), 'utf8');
    writeReference(tmp);
    expect(readFileSync(join(tmp, REFERENCE), 'utf8')).toBe(once);
  });
});
