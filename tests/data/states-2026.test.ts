import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { loadCrosswalk } from '../../pipeline/crosswalk.ts';
import { TOPO_STATES } from '../../pipeline/geo.ts';
import { latestSnapshot } from '../../pipeline/lib/snapshot.ts';
import { pushbuildAdapter } from '../../pipeline/sources/pushbuild.ts';
import type { RaceFile, RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete } from '../../pipeline/validate.ts';

// Phase 11: the 2026 county-reporting states, checked against the committed outputs and the raw feed.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const csv = <T>(p: string) => parse(read(p), { columns: true, skip_empty_lines: true }) as T[];

/** County-equivalent units in each Phase 11 state (Census 2025 file). */
const EXPECTED_UNITS: Record<string, number> = {
  AR: 75, AZ: 15, CO: 64, FL: 67, GA: 159, IA: 99, ID: 44, IN: 92, LA: 64, MD: 24,
  MN: 87, MO: 115, NC: 100, OH: 88, PA: 67, SC: 46, UT: 29, VA: 133, WA: 39,
};
const PHASE_11 = Object.keys(EXPECTED_UNITS);

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  office: string;
  status: string;
  as_of: string;
  file: string;
  unit_count: number;
  validation: { tier1: string; tier2: string; max_diff_pct: number };
}
interface Cov {
  year: number;
  state_po: string;
  office: string;
  state: string;
  note: string;
}
const manifest = JSON.parse(read('public/data/v1/manifest.json')) as { races: Meta[]; coverage: Cov[] };
const units = csv<{ unit_id: string; state_po: string; name: string; kind: string }>('data/crosswalk/units.csv');
const races2026 = manifest.races.filter((r) => r.year === 2026);
const raceFile = (m: Meta) => JSON.parse(read(`public/data/v1/${m.file}`)) as RaceFile;
const map = csv<RaceMapRow>('data/overrides/race_map.csv');

describe('registry and geometry', () => {
  it('each Phase 11 state has the expected number of units', () => {
    for (const [st, n] of Object.entries(EXPECTED_UNITS)) {
      expect(units.filter((u) => u.state_po === st), st).toHaveLength(n);
    }
  });

  it('Virginia has 133 units: 95 counties and 38 independent cities', () => {
    const va = units.filter((u) => u.state_po === 'VA');
    expect(va).toHaveLength(133);
    expect(va.filter((u) => u.kind === 'county')).toHaveLength(95);
    expect(va.filter((u) => u.kind === 'independent_city')).toHaveLength(38);
    // Fairfax, Richmond and Roanoke exist as both a county and a city, with different ids.
    for (const name of ['Fairfax', 'Richmond', 'Roanoke']) {
      const same = va.filter((u) => u.name === name);
      expect(same.map((u) => u.kind).sort(), name).toEqual(['county', 'independent_city']);
    }
  });

  it('every state except Alaska has a county TopoJSON whose ids equal its registry units (Alaska: tests/data/alaska.test.ts)', () => {
    expect(TOPO_STATES).not.toContain('AK');
    expect(TOPO_STATES).toHaveLength(50);
    for (const st of TOPO_STATES) {
      const p = `public/data/v1/geo/states/${st}.topo.json`;
      expect(existsSync(join(root, p)), st).toBe(true);
      const topo = JSON.parse(read(p));
      const ids: string[] = topo.objects.counties.geometries.map((g: { id: string }) => g.id).sort();
      // Units that hold votes tied to no county (Rhode Island 44999) have no geometry.
      expect(ids, st).toEqual(units.filter((u) => u.state_po === st && u.kind !== 'unallocated').map((u) => u.unit_id).sort());
      expect(Buffer.byteLength(read(p)), st).toBeLessThan(400 * 1024);
    }
  });
});

describe('emitted races', () => {
  const emitted = races2026.filter((r) => PHASE_11.includes(r.state_po));

  it('has races for every Phase 11 state except Missouri (partial) and Utah (no candidate contests)', () => {
    const have = new Set(emitted.map((r) => r.state_po));
    expect(PHASE_11.filter((s) => !have.has(s)).sort()).toEqual(['MO', 'UT']);
  });

  it('every race covers exactly its state units, is complete, and passed Tier 1', () => {
    for (const m of emitted) {
      const r = raceFile(m);
      const want = units.filter((u) => u.state_po === m.state_po).map((u) => u.unit_id).sort();
      expect(r.units, m.race_id).toEqual(want);
      expect(m.unit_count, m.race_id).toBe(EXPECTED_UNITS[m.state_po]);
      expect(() => assertComplete(r), m.race_id).not.toThrow();
      expect(m.validation.tier1, m.race_id).toBe('pass');
      expect(m.status, m.race_id).toBe('unofficial');
      expect(m.as_of, m.race_id).toBe(m.state_po === 'NC' ? '2026-11-13' : '2026-11-06');
    }
  });

  it('county sums reproduce the feed statewide row, recomputed here without the pipeline', () => {
    const dir = latestSnapshot(join(root, 'data/raw'), 'pushbuild-2026');
    const byFile = new Map<string, Record<string, string>[]>();
    // North Carolina is no longer read from the feed (D-106); tests/data/nc-sbe.test.ts checks it against its source.
    for (const m of emitted.filter((x) => x.state_po !== 'NC')) {
      const mm = map.find((x) => x.race_id === m.race_id)!;
      if (!byFile.has(mm.source_file)) byFile.set(mm.source_file, csv<Record<string, string>>(join('data/raw/pushbuild-2026', dir.split(/[\\/]/).pop()!, mm.source_file)));
      const rows = byFile.get(mm.source_file)!.filter((r) => r.state === mm.state_po && r.contest === mm.source_contest);
      const state = new Map<string, number>();
      for (const r of rows) if (r.level === 'state') state.set(r.candidate.trim(), (state.get(r.candidate.trim()) ?? 0) + Number(r.votes));
      const race = raceFile(m);
      race.candidates.forEach((c, i) => {
        const got = race.votes[i]!.reduce<number>((s, v) => s + v!, 0);
        // Fusion lines for one candidate share a name in the feed, so the state row is also summed by name.
        const want = state.get(c.name);
        expect(want, `${m.race_id} ${c.name}`).toBeDefined();
        expect(Math.abs(got - want!), `${m.race_id} ${c.name}`).toBeLessThanOrEqual(Math.max(50, want! * 0.001));
      });
    }
  });

  it('keeps write-in buckets out of the candidate list', () => {
    for (const m of emitted) {
      for (const c of raceFile(m).candidates) expect(c.name, m.race_id).not.toMatch(/\bwrite[- ]?ins?\b/i);
    }
  });

  it('Virginia 2026 U.S. Senate has all 133 units', () => {
    const m = emitted.find((r) => r.race_id === '2026-VA-us-senate-gen')!;
    const r = raceFile(m);
    expect(r.units).toHaveLength(133);
    expect(r.units).toContain('51600'); // Fairfax city
    expect(r.units).toContain('51059'); // Fairfax County
    expect(r.units).toContain('51760'); // Richmond city
    expect(r.units).toContain('51159'); // Richmond County
    const i = (id: string) => r.units.indexOf(id);
    // The city and the county are different units with different results.
    expect(r.total_votes[i('51600')]).not.toBe(r.total_votes[i('51059')]);
  });
});

describe('geography labels', () => {
  const xw = loadCrosswalk(root, read('data/crosswalk/units.csv'));
  const dir = latestSnapshot(join(root, 'data/raw'), 'pushbuild-2026');

  it('every county label of every mapped 2026 race resolves, and no two labels share a unit', () => {
    const files = new Set(map.filter((m) => m.source_id === 'pushbuild-2026').map((m) => m.source_file));
    for (const f of files) {
      const mine = map.filter((m) => m.source_file === f);
      const st = mine[0]!.state_po;
      for (const m of mine) {
        // The adapter throws on an unmatched label.
        expect(() => pushbuildAdapter(read(join('data/raw/pushbuild-2026', dir.split(/[\\/]/).pop()!, f)), [m], xw), m.race_id).not.toThrow();
      }
      const labels = new Set<string>();
      for (const r of csv<Record<string, string>>(join('data/raw/pushbuild-2026', dir.split(/[\\/]/).pop()!, f))) {
        if (r.level === 'county' && r.county!.trim() !== '' && mine.some((m) => m.source_contest === r.contest)) labels.add(r.county!);
      }
      const ids = [...labels].filter((l) => !xw.isExcluded('pushbuild-2026', st, l)).map((l) => xw.resolve('pushbuild-2026', st, l));
      // Connecticut and Rhode Island report by town, so many labels share one unit by design (tests/data/new-england.test.ts).
      if (st === 'CT' || st === 'RI') continue;
      expect(new Set(ids).size, `${st} labels map to distinct units`).toBe(ids.length);
    }
  }, 120_000);

  it('an unmatched label is an error, not a guess', () => {
    expect(() => xw.resolve('pushbuild-2026', 'VA', 'Fairfax')).toThrow(/Unmatched|ambiguous/);
    expect(() => xw.resolve('pushbuild-2026', 'AZ', 'Apache Countyy')).toThrow(/Unmatched/);
  });

  it('Louisiana parishes, Maryland and Missouri special cases resolve to the right units', () => {
    expect(xw.resolve('pushbuild-2026', 'LA', 'La Salle')).toBe('22059');
    expect(xw.resolve('pushbuild-2026', 'MD', 'Baltimore City')).toBe('24510');
    expect(xw.resolve('pushbuild-2026', 'MD', 'Baltimore County')).toBe('24005');
    expect(xw.resolve('pushbuild-2026', 'MO', 'St. Louis')).toBe('29189');
    expect(xw.resolve('pushbuild-2026', 'MO', 'St. Louis City')).toBe('29510');
    expect(xw.resolve('pushbuild-2026', 'VA', 'RICHMOND CITY')).toBe('51760');
    expect(xw.resolve('pushbuild-2026', 'VA', 'RICHMOND COUNTY')).toBe('51159');
  });

  it('feed rows with a blank county label are skipped, not treated as a county', () => {
    const header = 'state,level,county,contest,candidate,party,votes,pct,contestTotalVotes\n';
    const text =
      header +
      'AZ,county,Apache County,X,Cand A,Democratic,10,0,10\n' +
      'AZ,county,,X,Cand A,Democratic,99,0,99\n';
    const m = { source_id: 'pushbuild-2026', source_contest: 'X', race_id: 'r', state_po: 'AZ' } as RaceMapRow;
    const res = pushbuildAdapter(text, [m], xw);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]!.votes).toBe(10);
  });
});

describe('coverage matrix', () => {
  const doc = read('docs/coverage-2026.md');

  it('is consistent with the manifest: every emitted race is ok, every partial race is absent', () => {
    const ok = manifest.coverage.filter((c) => c.year === 2026 && c.state === 'ok');
    expect(ok).toHaveLength(races2026.length);
    for (const c of ok) {
      expect(races2026.some((r) => r.race_id === `2026-${c.state_po}-${c.office}-gen`), `${c.state_po} ${c.office}`).toBe(true);
    }
    const partial = manifest.coverage.filter((c) => c.year === 2026 && c.state === 'partial' && c.office !== 'all');
    for (const c of partial) {
      expect(races2026.some((r) => r.race_id === `2026-${c.state_po}-${c.office}-gen`), `${c.state_po} ${c.office}`).toBe(false);
    }
  });

  it('Missouri is the only partial race and says why', () => {
    const partial = manifest.coverage.filter((c) => c.year === 2026 && c.state === 'partial' && c.office !== 'all');
    expect(partial.map((c) => `${c.state_po} ${c.office}`)).toEqual(['MO auditor']);
    expect(partial[0]!.note).toMatch(/Tier 1/);
  });

  it('every state and DC has exactly one status line in the document', () => {
    const section = doc.slice(doc.indexOf('## States'), doc.indexOf('## Races'));
    const stateRows = section.split('\n').filter((l) => /^\| [A-Z]{2} \|/.test(l));
    expect(stateRows).toHaveLength(51);
    const status = (st: string) => stateRows.find((l) => l.startsWith(`| ${st} |`))!.split('|')[2]!.trim();
    for (const st of PHASE_11.filter((s) => s !== 'MO' && s !== 'UT')) expect(status(st), st).toBe('ok');
    expect(status('MO')).toBe('partial');
    expect(status('UT')).toBe('pending');
    expect(status('AK')).toBe('ok'); // Phase 15
    // Phase 14: the town-reporting states roll up to planning regions (CT) and counties (RI).
    for (const st of ['CT', 'RI']) expect(status(st), st).toBe('ok');
    expect(status('TX')).toBe('ok');
  });

  it('race counts per state in the document equal the manifest', () => {
    for (const st of PHASE_11) {
      const line = doc.split('\n').find((l) => l.startsWith(`| ${st} |`))!;
      const n = Number(line.split('|')[3]!.trim());
      expect(n, st).toBe(races2026.filter((r) => r.state_po === st).length);
    }
  });
});
