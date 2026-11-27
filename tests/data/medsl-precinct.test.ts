import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { STATEWIDE_OFFICES, isNonCandidateLine } from '../../pipeline/sources/medsl-precinct.ts';

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  office: string;
  office_label: string;
  status: string;
  file: string;
  source_ids: string[];
  unit_count: number;
  validation: { tier1: string; tier2: string };
}
interface Race {
  units: string[];
  candidates: { name: string }[];
  votes: (number | null)[][];
  other_votes: (number | null)[];
  total_votes: (number | null)[];
}
const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, 'public/data/v1/manifest.json'), 'utf8')) as {
  races: Meta[];
  coverage: { year: number; state_po: string; office: string; state: string; note: string }[];
};
const snapDir = join(root, 'data/raw/medsl-2024-precinct/2026-11-27');
const mine = manifest.races.filter((r) => r.source_ids.includes('medsl-2024-precinct'));
const race = (m: Meta) => JSON.parse(readFileSync(join(root, 'public/data/v1', m.file), 'utf8')) as Race;
const inScope = new Set(Object.values(STATEWIDE_OFFICES).map((s) => s.office));
const gaps = manifest.coverage.filter((c) => c.year === 2024 && c.state === 'partial' && inScope.has(c.office));

/** County codes MEDSL still uses that the 2025 boundary file renamed (Shannon County SD became Oglala Lakota County). */
const RENAMED_FIPS: Record<string, string> = { '46113': '46102' };

type Raw = Record<string, string>;
const rawRows = (file: string): Raw[] =>
  parse(gunzipSync(readFileSync(join(snapDir, file))).toString('utf8'), { columns: true, skip_empty_lines: true, relax_quotes: true }) as Raw[];

describe('Phase 13: 2024 statewide offices from MEDSL precinct files', () => {
  it('emits statewide offices and every one is unofficial with no Tier 2 claim', () => {
    expect(mine.length).toBeGreaterThan(40);
    for (const m of mine) {
      expect(m.year).toBe(2024);
      expect(m.status, m.race_id).toBe('unofficial');
      expect(m.validation.tier2, m.race_id).toBe('pending');
      expect(inScope.has(m.office), m.race_id).toBe(true);
    }
  });

  it('every emitted race has every county of its state, with no null and with totals that add up', () => {
    for (const m of mine) {
      const r = race(m);
      expect(r.units.length, m.race_id).toBe(m.unit_count);
      r.units.forEach((u, i) => {
        const cands = r.votes.reduce((s, c) => s + c[i]!, 0);
        expect(r.votes.every((c) => c[i] !== null) && r.other_votes[i] !== null, `${m.race_id} ${u}`).toBe(true);
        expect(r.total_votes[i], `${m.race_id} ${u}`).toBe(cands + r.other_votes[i]!);
      });
    }
  });

  it('county sums match an independent recount of the raw precinct rows (all races, every county and candidate)', () => {
    const byFile = new Map<string, Meta[]>();
    for (const m of mine) {
      const f = `${m.state_po.toLowerCase()}.csv.gz`;
      byFile.set(f, [...(byFile.get(f) ?? []), m]);
    }
    let checkedCells = 0;
    for (const [file, metas] of byFile) {
      const rows = rawRows(file);
      for (const m of metas) {
        const spec = Object.entries(STATEWIDE_OFFICES).filter(([, s]) => s.office === m.office).map(([k]) => k);
        // precinct -> mode rows -> value; TOTAL rows if the precinct has them, otherwise all modes
        const groups = new Map<string, { total: number; any: number; hasTotal: boolean; totalSum: number }>();
        for (const x of rows) {
          if (!spec.includes(x.office!.toUpperCase()) || x.stage !== 'GEN' || x.special === 'TRUE') continue;
          if (isNonCandidateLine(x.candidate!) || x.writein === 'TRUE') continue;
          expect(x.votes).toMatch(/^\d+(\.0)?$/);
          const key = `${x.county_fips}|${x.candidate}|${x.jurisdiction_fips}|${x.precinct}`;
          const g = groups.get(key) ?? { total: 0, any: 0, hasTotal: false, totalSum: 0 };
          const v = Number(x.votes);
          g.any += v;
          if (x.mode === 'TOTAL') {
            g.hasTotal = true;
            g.totalSum += v;
          }
          groups.set(key, g);
        }
        const county = new Map<string, number>();
        for (const [key, g] of groups) {
          const [fips, cand] = key.split('|');
          const k = `${fips}|${cand}`;
          county.set(k, (county.get(k) ?? 0) + (g.hasTotal ? g.totalSum : g.any));
        }
        const r = race(m);
        // candidate lines are fused by name in the race file, and a name can appear under two parties
        const perName = new Map<string, number>();
        for (const [k, v] of county) {
          const [fips, cand] = k.split('|');
          const f = fips!.padStart(5, '0');
          const key = `${RENAMED_FIPS[f] ?? f}|${cand!.trim()}`;
          perName.set(key, (perName.get(key) ?? 0) + v);
        }
        r.candidates.forEach((c, k) => {
          r.units.forEach((u, i) => {
            expect(r.votes[k]![i], `${m.race_id} ${u} ${c.name}`).toBe(perName.get(`${u}|${c.name}`) ?? 0);
            checkedCells++;
          });
        });
      }
    }
    // every candidate x county cell of every emitted race was compared
    expect(checkedCells).toBe(mine.reduce((s, m) => s + race(m).candidates.length * m.unit_count, 0));
    expect(checkedCells).toBeGreaterThan(5000);
  }, 180000);

  it('nothing found in the raw snapshot is silently dropped: each office is on the map or listed as a gap', () => {
    const files = readdirSync(snapDir).filter((f) => f.endsWith('.csv.gz'));
    expect(files.length).toBeGreaterThan(10);
    let offices = 0;
    for (const f of files) {
      const st = f.slice(0, 2).toUpperCase();
      for (const contest of new Set(rawRows(f).map((r) => r.office!.trim().toUpperCase()))) {
        const slug = STATEWIDE_OFFICES[contest]!.office;
        const onMap = mine.some((m) => m.state_po === st && m.office === slug);
        const gap = gaps.some((g) => g.state_po === st && g.office === slug);
        expect(onMap !== gap, `${st} ${contest}: on map ${onMap}, gap ${gap}`).toBe(true);
        offices++;
      }
    }
    expect(offices).toBe(mine.length + gaps.length);
  }, 180000);

  it('every gap says why, and Missouri is a gap because Kansas City cannot be assigned to a county', () => {
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) expect(g.note, `${g.state_po} ${g.office}`).toMatch(/^Not emitted: .{20,}/);
    const mo = gaps.filter((g) => g.state_po === 'MO');
    expect(mo.map((g) => g.office).sort()).toEqual(['attorney-general', 'governor', 'lt-governor', 'secretary-of-state', 'treasurer']);
    for (const g of mo) expect(g.note).toMatch(/KANSAS CITY/);
  });

  it('Governor 2024 is on the map for the states whose data is complete, and not for the gap states', () => {
    const onMap = mine.filter((m) => m.office === 'governor').map((m) => m.state_po).sort();
    const gap = gaps.filter((g) => g.office === 'governor').map((g) => g.state_po).sort();
    expect(onMap).toEqual(['DE', 'NC', 'NH', 'UT', 'VT', 'WA', 'WV', 'MT'].sort());
    expect(gap).toEqual(['IN', 'MO', 'ND']);
    // Texas has no Governor 2024 race: no Governor election was held in Texas in 2024.
    expect([...onMap, ...gap].length).toBe(11);
  });

  it('non-candidate lines are not candidates in any emitted race', () => {
    for (const m of mine) {
      for (const c of race(m).candidates) {
        expect(isNonCandidateLine(c.name), `${m.race_id}: ${c.name}`).toBe(false);
        expect(c.name, m.race_id).not.toMatch(/OVERVOTE|UNDERVOTE|BLANK|TOTAL|INVALID|NOT QUALIFIED/i);
      }
    }
  });

  it('the generated coverage matrix lists every emitted office and every gap', () => {
    const doc = readFileSync(join(root, 'docs/coverage-2024-statewide.md'), 'utf8');
    for (const g of gaps) expect(doc).toContain(`- ${g.state_po} ${g.office}: `);
    for (const m of mine) expect(doc).toContain(m.office_label);
    expect(doc).toMatch(/Governor: comparable to 2026/);
    expect(doc).toMatch(/\| TX \|.*Texas Legislative Council/);
    expect(doc).toMatch(/\| AK \|/);
  });
});
