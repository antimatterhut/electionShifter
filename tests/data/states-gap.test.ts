import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { latestSnapshot } from '../../pipeline/lib/snapshot.ts';
import { readXls } from '../../pipeline/lib/xls.ts';
import { readXlsx } from '../../pipeline/lib/xlsx.ts';
import { readZip } from '../../pipeline/lib/zip.ts';
import type { RaceFile, RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete } from '../../pipeline/validate.ts';

// Phase 16: 2026 gap states, group 1. Every county value is recounted from the raw state files here, without the
// pipeline adapters (only the file-format readers are shared).

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const csv = <T>(text: string, extra: object = {}) => parse(text, { columns: true, skip_empty_lines: true, bom: true, ...extra }) as T[];

/** State -> [county units, races on the map]. */
const DONE: Record<string, [number, number]> = {
  AL: [67, 16], CA: [58, 8], DE: [3, 4], NE: [93, 6], NM: [33, 8], SD: [66, 8], VT: [14, 6],
};
const PENDING = ['KS', 'MI', 'NJ', 'WI'];
const SOURCE: Record<string, string> = {
  AL: 'al-sos-2026', CA: 'ca-sos-2026', DE: 'de-doe-2026', NE: 'ne-sos-2026', NM: 'nm-sos-2026', SD: 'sd-sos-2026', VT: 'vt-sos-2026',
};

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  status: string;
  file: string;
  unit_count: number;
  source_ids: string[];
  source_label: string;
  method_note: string | null;
  validation: { tier1: string; tier2: string; max_diff_pct: number };
}
const manifest = JSON.parse(read('public/data/v1/manifest.json')) as {
  races: Meta[];
  coverage: { year: number; state_po: string; office: string; state: string; note: string }[];
};
const units = csv<{ unit_id: string; state_po: string; name: string }>(read('data/crosswalk/units.csv'));
const map = csv<RaceMapRow>(read('data/overrides/race_map.csv'));
const races = manifest.races.filter((r) => r.year === 2026 && DONE[r.state_po] !== undefined);
const raceFile = (m: Meta) => JSON.parse(read(`public/data/v1/${m.file}`)) as RaceFile;

const squash = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const key = (s: string) => s.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase();
const num = (v: unknown) => {
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isInteger(n)) throw new Error(`not a number: ${String(v)}`);
  return n;
};
function unitByName(st: string, name: string): string {
  const hit = units.filter((u) => u.state_po === st && key(u.name) === key(name.replace(/\(Vote Center\)/, '')));
  if (hit.length !== 1) throw new Error(`${st}: ${hit.length} units named ${name}`);
  return hit[0]!.unit_id;
}

const rawDir = (source: string) => latestSnapshot(join(root, 'data/raw'), source);
const rawBytes = (source: string, file: string) => readFileSync(join(rawDir(source), file));
const rawText = (source: string, file: string) => rawBytes(source, file).toString('utf8').replace(/^﻿/, '');

/** candidate name -> unit id -> votes */
type Counts = Map<string, Map<string, number>>;
function add(c: Counts, name: string, unit: string, v: number): void {
  const m = c.get(name) ?? new Map<string, number>();
  m.set(unit, (m.get(unit) ?? 0) + v);
  c.set(name, m);
}

const alSheets = readZip(rawBytes('al-sos-2026', '2026GeneralElectionPrecinctResults.zip')).map((e) => ({
  county: e.name.replace(/^2026_GENERAL_ELECTION-|\.xls$/g, ''),
  rows: readXls(e.data)[0]!.rows,
}));
const exportSheets = new Map<string, ReturnType<typeof readXlsx>>();
const sheetsOf = (source: string, file: string) => {
  const k = `${source}/${file}`;
  if (!exportSheets.has(k)) exportSheets.set(k, readXlsx(rawBytes(source, file)));
  return exportSheets.get(k)!;
};
const totalsCsv = (source: string, file: string) =>
  csv<Record<string, string>>(rawText(source, file.replace('-by-county.xlsx', '-totals.csv')), { relax_quotes: true, relax_column_count: true });

function recount(m: RaceMapRow): Counts {
  const out: Counts = new Map();
  const st = m.state_po;
  if (st === 'AL') {
    for (const { county, rows } of alSheets) {
      const unit = unitByName(st, county);
      for (const r of rows) {
        const name = squash(r![2]);
        if (squash(r![0]) !== m.source_contest || /^(Over|Under) Votes$/.test(name)) continue;
        add(out, name, unit, r!.slice(3).reduce<number>((s, v) => s + num(v), 0));
      }
    }
  } else if (st === 'CA') {
    for (const e of JSON.parse(rawText(m.source_id, m.source_file)) as { raceTitle: string; candidates: { Name: string; Votes: string }[] }[]) {
      const county = /- (.+?)(?: County)? Results$/.exec(e.raceTitle)![1]!;
      if (county === 'Statewide') continue;
      for (const c of e.candidates) add(out, squash(c.Name), unitByName(st, county), num(c.Votes));
    }
  } else if (st === 'DE') {
    for (const e of JSON.parse(rawText(m.source_id, m.source_file)) as Record<string, unknown>[]) {
      if (e['Contest Title'] !== m.source_contest) continue;
      for (const c of ['New Castle', 'Kent', 'Sussex']) add(out, squash(e['Candidate Name']), unitByName(st, c), num(e[c]));
    }
  } else if (st === 'VT') {
    const election = JSON.parse(rawText(m.source_id, 'election.json')) as { townDistricts: { townId: number; countyName: string }[] };
    const county = new Map(election.townDistricts.map((t) => [t.townId, t.countyName]));
    const results = JSON.parse(rawText(m.source_id, m.source_file)) as {
      d: { o: { on: string; cs: { tid: number; rc: { cn: string; vc: number }[]; wc: { vc: number }[] }[] }[] }[];
    };
    for (const p of results.d[0]!.o.find((o) => o.on === m.source_contest)!.cs) {
      if (p.tid === 0) continue;
      const unit = unitByName(st, county.get(p.tid)!);
      for (const c of p.rc) add(out, squash(c.cn), unit, c.vc);
      for (const w of p.wc) add(out, 'write-ins', unit, w.vc);
    }
  } else {
    const id = totalsCsv(m.source_id, m.source_file).find((r) => squash(r.RaceName) === m.source_contest)!.RaceID!;
    const sheet = sheetsOf(m.source_id, m.source_file).find((s) => new RegExp(`^(Total)?${id}\\D`).test(s.name))!;
    const names = sheet.rows[6]!.slice(2).map(squash);
    for (const r of sheet.rows.slice(7)) {
      if (!r?.length || r[1] === 'TOTALS') continue;
      names.forEach((n, i) => add(out, n, unitByName(st, String(r[1])), num(r[i + 2])));
    }
  }
  return out;
}

describe('Phase 16 states on the map', () => {
  it('has the expected races per state, each covering every county', () => {
    for (const [st, [nUnits, nRaces]] of Object.entries(DONE)) {
      const mine = races.filter((r) => r.state_po === st);
      expect(mine, st).toHaveLength(nRaces);
      const want = units.filter((u) => u.state_po === st).map((u) => u.unit_id).sort();
      expect(want, st).toHaveLength(nUnits);
      for (const m of mine) {
        const r = raceFile(m);
        expect(r.units, m.race_id).toEqual(want);
        expect(m.unit_count, m.race_id).toBe(nUnits);
        expect(() => assertComplete(r), m.race_id).not.toThrow();
      }
    }
  });

  it('every race passed Tier 1, is unofficial, and names a state election office source', () => {
    for (const m of races) {
      expect(m.validation.tier1, m.race_id).toBe('pass');
      expect(m.validation.tier2, m.race_id).toBe('pending');
      expect(m.status, m.race_id).toBe('unofficial');
      expect(m.source_ids, m.race_id).toEqual([SOURCE[m.state_po]]);
      expect(m.source_label, m.race_id).toMatch(/Secretary of State|Department of Elections/);
      // Only Alabama's check total comes from an earlier count, so only it may differ at all.
      if (m.state_po === 'AL') expect(m.method_note, m.race_id).toMatch(/election-night/);
      else expect(m.validation.max_diff_pct, m.race_id).toBe(0);
    }
  });

  it('every county value of every race equals a recount from the raw state files', () => {
    for (const m of races) {
      const r = raceFile(m);
      const got = recount(map.find((x) => x.race_id === m.race_id)!);
      const writeIn = /^write-ins?$/i;
      const named = [...got.keys()].filter((n) => !writeIn.test(n)).sort();
      expect(r.candidates.map((c) => c.name).sort(), m.race_id).toEqual(named);
      r.candidates.forEach((c, k) => {
        expect(r.votes[k], `${m.race_id} ${c.name}`).toEqual(r.units.map((u) => got.get(c.name)!.get(u)!));
      });
      const other = [...got.keys()].find((n) => writeIn.test(n));
      expect(r.other_votes, m.race_id).toEqual(r.units.map((u) => (other === undefined ? 0 : got.get(other)!.get(u)!)));
    }
  }, 60_000);

  it('statewide totals in the pinned snapshot (checked against each state’s own totals)', () => {
    const sums = (id: string) => {
      const r = raceFile(races.find((x) => x.race_id === id)!);
      return r.votes.slice(0, 2).map((v) => v.reduce<number>((s, x) => s + x!, 0));
    };
    expect(sums('2026-AL-governor-gen')).toEqual([806868, 872910]);
    expect(sums('2026-CA-governor-gen')).toEqual([8740865, 4571086]);
    expect(sums('2026-DE-us-senate-gen')).toEqual([240587, 137837]);
    expect(sums('2026-NE-governor-gen')).toEqual([328306, 385502]);
    expect(sums('2026-NM-governor-gen')).toEqual([416455, 309547]);
    expect(sums('2026-SD-governor-gen')).toEqual([111161, 193335]);
    expect(sums('2026-VT-governor-gen')).toEqual([141631, 162048]);
  });
});

describe('internal consistency of the raw files', () => {
  it('Nebraska, New Mexico and South Dakota: county sums equal both the TOTALS row and the totals CSV', () => {
    for (const m of map.filter((x) => ['ne-sos-2026', 'nm-sos-2026', 'sd-sos-2026'].includes(x.source_id))) {
      const rows = totalsCsv(m.source_id, m.source_file).filter((r) => squash(r.RaceName) === m.source_contest);
      const sheet = sheetsOf(m.source_id, m.source_file).find((s) => new RegExp(`^(Total)?${rows[0]!.RaceID}\\D`).test(s.name))!;
      const names = sheet.rows[6]!.slice(2).map(squash);
      const totals = sheet.rows.find((r) => r?.[1] === 'TOTALS')!;
      const counted = recount(m);
      names.forEach((n, i) => {
        const sum = [...counted.get(n)!.values()].reduce((s, v) => s + v, 0);
        expect(sum, `${m.race_id} ${n}`).toBe(num(totals[i + 2]));
        expect(sum, `${m.race_id} ${n}`).toBe(num(rows.find((r) => squash(r.CandidateName) === n)!.CandidateVotes));
      });
    }
  });

  it('New Mexico: the absentee, early and election-day sheets add up to the total sheet where none is withheld', () => {
    let compared = 0;
    let withheld = 0;
    for (const file of ['statewide-by-county.xlsx', 'federal-by-county.xlsx']) {
      const sheets = sheetsOf('nm-sos-2026', file);
      const grid = (prefix: string) => sheets.filter((s) => s.name.startsWith(prefix));
      const totals = grid('Total');
      expect(totals.length).toBeGreaterThan(0);
      totals.forEach((t, i) => {
        const parts = ['Absentee', 'Early', 'ElectionDay'].map((p) => grid(p)[i]!);
        for (let r = 7; r < t.rows.length; r++) {
          // A method sheet's TOTALS row leaves out its withheld county cells, so only county rows are compared.
          if (t.rows[r]![1] === 'TOTALS') continue;
          for (let c = 2; c < t.rows[r]!.length; c++) {
            // The state writes * for some small per-method counts. The total sheet never does.
            const cells = parts.map((p) => p.rows[r]![c]);
            if (t.rows[r]![c] === '*') {
              // Only a U.S. House district sheet (not on the map) withholds a total.
              expect(t.name).toMatch(/United States Repres/);
              continue;
            }
            const total = num(t.rows[r]![c]);
            const shown = cells.filter((v) => v !== '*').reduce<number>((s, v) => s + num(v), 0);
            if (cells.includes('*')) {
              withheld++;
              expect(shown, `${t.name} row ${r + 1}`).toBeLessThanOrEqual(total);
            } else {
              compared++;
              expect(shown, `${t.name} row ${r + 1}`).toBe(total);
            }
          }
        }
      });
    }
    expect(compared).toBeGreaterThan(withheld);
    expect(compared).toBeGreaterThan(200);
  });

  it('Alabama: in precinct columns, a contest’s votes plus over and under votes equal the ballots cast', () => {
    const mismatched: string[] = [];
    let checked = 0;
    for (const { county, rows } of alSheets) {
      const ballots = rows.find((r) => squash(r![0]) === 'BALLOTS CAST - TOTAL')!;
      const contest = rows.filter((r) => squash(r![0]) === 'GOVERNOR');
      for (let c = 3; c < rows[0]!.length; c++) {
        const label = squash(rows[0]![c]);
        // The file does not count absentee and provisional ballots in these columns consistently.
        if (/ABSENTEE|PROVISIONAL/.test(label)) continue;
        checked++;
        if (contest.reduce((s, r) => s + num(r![c]), 0) !== num(ballots[c])) mismatched.push(`${county} ${label}`);
      }
    }
    expect(checked).toBeGreaterThan(1500);
    expect(mismatched).toHaveLength(3); // three precincts disagree in the source itself
  });

  it('every file in the Phase 16 snapshots came from a .gov address', () => {
    for (const source of Object.values(SOURCE)) {
      const meta = JSON.parse(rawText(source, 'SOURCE.json')) as { urls: string[] };
      expect(meta.urls.length, source).toBeGreaterThan(0);
      for (const u of meta.urls) expect(new URL(u).hostname, source).toMatch(/\.gov$/);
    }
  });
});

describe('Phase 16 coverage', () => {
  it('Kansas, Michigan, New Jersey and Wisconsin are pending, with a written reason and no 2026 race', () => {
    for (const st of PENDING) {
      expect(manifest.races.filter((r) => r.year === 2026 && r.state_po === st), st).toEqual([]);
      const rows = manifest.coverage.filter((c) => c.year === 2026 && c.state_po === st);
      expect(rows, st).toHaveLength(1);
      expect(rows[0]!.state, st).toBe('pending');
      expect(rows[0]!.note, st).toMatch(/2026-11-27/);
      expect(rows[0]!.note.length, st).toBeGreaterThan(80);
    }
  });

  it('the coverage document shows every Phase 16 state as ok or pending', () => {
    const doc = read('docs/coverage-2026.md');
    const status = (st: string) => doc.split('\n').find((l) => l.startsWith(`| ${st} |`))!.split('|')[2]!.trim();
    for (const st of Object.keys(DONE)) expect(status(st), st).toBe('ok');
    for (const st of PENDING) expect(status(st), st).toBe('pending');
  });
});
