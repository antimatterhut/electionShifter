import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { tier2 } from '../../pipeline/validate.ts';
import type { RaceFile, ReferenceRow } from '../../pipeline/types.ts';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const csv = <T>(p: string, opts: Record<string, unknown> = {}) =>
  parse(read(p), { columns: true, skip_empty_lines: true, ...opts }) as T[];
const json = <T>(p: string) => JSON.parse(read(p)) as T;

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  office: string;
  seat: string | null;
  status: string;
  unit_count: number;
  file: string;
  method_note: string | null;
  source_ids: string[];
  validation: { tier1: string; tier2: string; max_diff_pct: number };
}
interface Manifest {
  races: Meta[];
  coverage: { year: number; state_po: string; office: string; state: string; note: string }[];
}
const manifest = json<Manifest>('public/data/v1/manifest.json');
// Phase 12 scope: President and U.S. Senate. Phase 13 added other statewide offices (tests/data/medsl-precinct.test.ts).
const FEDERAL = new Set(['president', 'us-senate']);
const races24 = manifest.races.filter((r) => r.year === 2024 && r.state_po !== 'TX' && FEDERAL.has(r.office));
const race = (m: Meta) => json<RaceFile>(`public/data/v1/${m.file}`);
const byId = (id: string) => manifest.races.find((r) => r.race_id === id);
const refs = csv<ReferenceRow>('data/reference/statewide_totals.csv');

const units = csv<{ unit_id: string; state_po: string }>('data/crosswalk/units.csv');
const stateUnits = (st: string) => units.filter((u) => u.state_po === st).map((u) => u.unit_id).sort();

const COUNTYPRES = 'data/raw/medsl-countypres/2026-11-27';
const MEDSL = 'data/raw/medsl-2024/2026-11-27';
const pres = csv<Record<string, string>>(`${COUNTYPRES}/countypres_2000-2024.tab`, {
  delimiter: '\t',
  relax_quotes: true,
}).filter((r) => r.year === '2024');
const senateCounty = csv<Record<string, string>>(`${MEDSL}/2024-senate-county.csv`);

/** Counties of the raw file that are documented as outside the 2024 map (AK) or that cannot be units. */
const LATER_PHASE = new Set(['AK']);
/**
 * Phase 14 moved Connecticut and Rhode Island to the town files (source `medsl-2024-town`, tests/data/new-england.test.ts):
 * CT is rolled up to planning regions and RI keeps its federal-precinct ballots in unit 44999, so RI is no longer partial.
 * These tests read the county files, so they cover the races built from them.
 */
const TOWN_STATES = ['CT', 'RI'];
const fromCountyFiles = (m: Meta) => !m.source_ids.includes('medsl-2024-town');
const PRES_PARTIAL = ['ME', 'MO'];
const SENATE_PARTIAL = ['ME', 'MS', 'VA'];

/** Independent re-implementation of the mode rule, straight from the raw rows. */
function rawCounty(st: string, group: 'DEMOCRAT' | 'REPUBLICAN'): Map<string, number> {
  const cells = new Map<string, { mode: string; v: number }[]>();
  for (const r of pres.filter((x) => x.state_po === st && x.party === group)) {
    const fips = r.county_fips!.padStart(5, '0');
    const list = cells.get(fips) ?? [];
    list.push({ mode: r.mode!, v: Number(r.candidatevotes || 0) });
    cells.set(fips, list);
  }
  const out = new Map<string, number>();
  for (const [f, rows] of cells) {
    const tot = rows.filter((x) => x.mode === 'TOTAL');
    out.set(f, (tot.length > 0 ? tot : rows).reduce((s, x) => s + x.v, 0));
  }
  return out;
}
const groupVotes = (rf: RaceFile, g: 'D' | 'R') =>
  rf.units.map((_, i) => rf.candidates.reduce((s, c, k) => s + (c.group === g ? (rf.votes[k]![i] ?? 0) : 0), 0));

describe('2024 raw snapshots', () => {
  it('the owner-downloaded file is a manual snapshot with its codebook and hashes', () => {
    const src = json<{ method: string; files: { path: string; sha256: string }[]; urls: string[] }>(`${COUNTYPRES}/SOURCE.json`);
    expect(src.method).toBe('manual');
    expect(src.urls[0]).toContain('10.7910/DVN/VOQCHQ');
    expect(src.files.map((f) => f.path).sort()).toEqual(['codebook.md', 'countypres_2000-2024.tab']);
    for (const f of src.files) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('the MEDSL repo snapshot is scripted, pinned, and holds the Senate county file', () => {
    const src = json<{ method: string; upstream_commit: string; files: { path: string }[] }>(`${MEDSL}/SOURCE.json`);
    expect(src.method).toBe('scripted');
    expect(src.upstream_commit).toBe('df531089c78e6d0098db1a6bfb3849a066a06995');
    expect(src.files.map((f) => f.path)).toContain('2024-senate-county.csv');
  });
});

describe('2024 President: no county is dropped by mode handling', () => {
  const presMeta = races24.filter((r) => r.office === 'president' && fromCountyFiles(r));

  it('the raw file really has counties with no TOTAL row (the trap this phase guards against)', () => {
    const noTotal = new Set<string>();
    const hasTotal = new Set<string>();
    for (const r of pres) (r.mode === 'TOTAL' ? hasTotal : noTotal).add(r.county_fips!);
    const only = [...noTotal].filter((f) => !hasTotal.has(f));
    expect(only.length).toBeGreaterThan(300);
  });

  it('every county in the raw file of an emitted state is in the race with votes', () => {
    for (const m of presMeta) {
      const rf = race(m);
      const rawFips = new Set(pres.filter((r) => r.state_po === m.state_po).map((r) => r.county_fips!.padStart(5, '0')));
      const have = new Set(rf.units.filter((_, i) => rf.total_votes[i] !== null && rf.total_votes[i]! > 0));
      // Kansas City and Oglala Lakota (renamed FIPS) are the only raw ids that are not units.
      const missing = [...stateUnits(m.state_po)].filter((u) => !have.has(u) && rawFips.has(u));
      expect(missing, m.race_id).toEqual([]);
      expect(rf.units, m.race_id).toEqual(stateUnits(m.state_po));
    }
  });

  it('Democratic and Republican county votes equal an independent recount of the raw rows', () => {
    for (const m of presMeta) {
      const rf = race(m);
      const d = rawCounty(m.state_po, 'DEMOCRAT');
      const r = rawCounty(m.state_po, 'REPUBLICAN');
      const gd = groupVotes(rf, 'D');
      const gr = groupVotes(rf, 'R');
      rf.units.forEach((u, i) => {
        if (rf.total_votes[i] === null) return; // declared gap (Kalawao)
        // South Dakota's Oglala Lakota is FIPS 46113 in the file and 46102 in the registry.
        const key = u === '46102' ? '46113' : u;
        expect(gd[i], `${m.race_id} ${u} D`).toBe(d.get(key));
        expect(gr[i], `${m.race_id} ${u} R`).toBe(r.get(key));
      });
    }
  });

  it('every emitted race is complete: no null in any county except a declared gap', () => {
    for (const m of races24) {
      const rf = race(m);
      const nulls = rf.units.filter((_, i) => rf.total_votes[i] === null);
      expect(nulls, m.race_id).toEqual(m.state_po === 'HI' ? ['15005'] : []);
    }
  });

  it('Hawaii has Kalawao as a blank unit, not a zero', () => {
    const rf = race(byId('2024-HI-president-gen')!);
    const i = rf.units.indexOf('15005');
    expect(rf.total_votes[i]).toBeNull();
    expect(rf.votes.every((c) => c[i] === null)).toBe(true);
    expect(rf.other_votes[i]).toBeNull();
  });

  it('Illinois counties with no line for one candidate are 0 only because the county totals reconcile', () => {
    const rf = race(byId('2024-IL-president-gen')!);
    const ol = rf.candidates.findIndex((c) => c.party === 'LIB');
    const il = pres.filter((r) => r.state_po === 'IL');
    const hasLine = new Set(il.filter((r) => r.party === 'LIBERTARIAN').map((r) => r.county_fips!.padStart(5, '0')));
    const noLine = [...new Set(il.map((r) => r.county_fips!.padStart(5, '0')))].filter((f) => !hasLine.has(f)).sort();
    expect(noLine).toHaveLength(6);
    for (const u of noLine) {
      expect(rf.votes[ol]![rf.units.indexOf(u)], u).toBe(0);
      const i = rf.units.indexOf(u);
      const sum = rf.candidates.reduce((s, _c, k) => s + rf.votes[k]![i]!, 0) + rf.other_votes[i]!;
      const rawTotal = Number(pres.find((r) => r.state_po === 'IL' && r.county_fips!.padStart(5, '0') === u)!.totalvotes);
      expect(sum).toBe(rawTotal);
    }
  });
});

describe('2024 President: blank cells', () => {
  it('New Mexico counties whose Libertarian TOTAL cell is blank are 0 only because the county totals reconcile', () => {
    const rf = race(byId('2024-NM-president-gen')!);
    const ol = rf.candidates.findIndex((c) => c.party === 'LIB');
    const nm = pres.filter((r) => r.state_po === 'NM');
    const blank = [
      ...new Set(
        nm.filter((r) => r.party === 'LIBERTARIAN' && r.mode === 'TOTAL' && r.candidatevotes === '').map((r) => r.county_fips!.padStart(5, '0')),
      ),
    ].sort();
    expect(blank).toHaveLength(4);
    for (const u of blank) {
      const i = rf.units.indexOf(u);
      expect(rf.votes[ol]![i], u).toBe(0);
      const sum = rf.candidates.reduce((t, _c, k) => t + rf.votes[k]![i]!, 0) + rf.other_votes[i]!;
      expect(sum, u).toBe(Number(nm.find((r) => r.county_fips!.padStart(5, '0') === u)!.totalvotes));
    }
  });
  it('no emitted 2024 MEDSL race has a derived zero outside Illinois and New Mexico (the report lists all of them)', () => {
    const doc = read('docs/crosscheck-2024.md');
    const row = /^\| (2024-[A-Z]{2}-[a-z-]+-gen) \| [a-z]+ \| (?:yes|no) \| [a-z ]+ \| [\d.]+ \| ([1-9]\d*) \|/gm;
    const withZeros = [...doc.matchAll(row)].map((m) => m[1]!);
    expect(withZeros.sort()).toEqual(['2024-IL-president-gen', '2024-NM-president-gen']);
  });
});

describe('2024 coverage and Tier 2', () => {
  it('President is emitted for every state with valid geography, and the rest are named', () => {
    const emitted = new Set(manifest.races.filter((r) => r.year === 2024 && r.office === 'president').map((r) => r.state_po));
    const all = new Set(units.map((u) => u.state_po));
    const missing = [...all].filter((s) => !emitted.has(s)).sort();
    expect(missing).toEqual([...LATER_PHASE, ...PRES_PARTIAL].sort());
    expect(emitted.size).toBe(48);
    for (const s of LATER_PHASE) {
      expect(manifest.coverage.find((c) => c.year === 2024 && c.state_po === s && c.office === 'all')!.state).toBe('pending');
    }
  });

  it('Senate is emitted for every state race in the file except the named ones', () => {
    const raw = new Set(senateCounty.map((r) => `${r.state_po}|${r.special}`));
    const want = [...raw].filter((k) => !LATER_PHASE.has(k.split('|')[0]!) && !k.startsWith('TX|')).map((k) => k.split('|')[0]!);
    const emitted = races24.filter((r) => r.office === 'us-senate').map((r) => r.state_po);
    // Connecticut and Rhode Island come from the town files; Connecticut is not in the Senate county file at all.
    expect([...new Set([...want.filter((s) => !SENATE_PARTIAL.includes(s)), ...TOWN_STATES])].sort()).toEqual([...new Set(emitted)].sort());
    expect(emitted.filter((s) => s === 'NE')).toHaveLength(2);
    expect(byId('2024-NE-us-senate-special-gen')!.seat).toBe('special');
    expect(byId('2024-TX-us-senate-gen')).toBeDefined();
  });

  it('exactly the expected races are partial, each with a stated reason', () => {
    const partial = manifest.coverage.filter((c) => c.year === 2024 && c.state === 'partial' && c.office !== 'all' && FEDERAL.has(c.office));
    const names = partial.map((c) => `${c.state_po} ${c.office}`).sort();
    expect(names).toEqual([...PRES_PARTIAL.map((s) => `${s} president`), ...SENATE_PARTIAL.map((s) => `${s} us-senate`)].sort());
    for (const c of partial) {
      expect(c.note, c.state_po).toMatch(/^Not emitted: /);
      expect(manifest.races.find((r) => r.year === 2024 && r.state_po === c.state_po && r.office === c.office)).toBeUndefined();
    }
    const note = (st: string, office: string) => partial.find((c) => c.state_po === st && c.office === office)!.note;
    expect(note('MO', 'president')).toMatch(/Tier 2/);
    expect(note('VA', 'us-senate')).toMatch(/51760/); // Richmond city is missing from the source file
  });

  it('every certified 2024 MEDSL race passes Tier 2, recomputed here from the race file and the reference', () => {
    const certified = races24.filter((r) => r.status === 'certified');
    expect(certified.length).toBeGreaterThan(50);
    for (const m of certified) {
      expect(m.validation.tier2, m.race_id).toBe('pass');
      const rf = race(m);
      const gaps = rf.units.map((_, i) => rf.total_votes[i] === null);
      const view: RaceFile = {
        ...rf,
        units: rf.units.filter((_, i) => !gaps[i]),
        votes: rf.votes.map((c) => c.filter((_, i) => !gaps[i])),
        other_votes: rf.other_votes.filter((_, i) => !gaps[i]),
        total_votes: rf.total_votes.filter((_, i) => !gaps[i]),
      };
      expect(() => tier2(view, refs), m.race_id).not.toThrow();
    }
  });

  it('a certified race has no race row flagged unofficial in the MEDSL state file; the others say why', () => {
    const state = {
      president: csv<Record<string, string>>(`${MEDSL}/2024-president-state.csv`),
      'us-senate': csv<Record<string, string>>(`${MEDSL}/2024-senate-state.csv`),
    };
    for (const m of races24) {
      const rows = state[m.office as 'president' | 'us-senate'].filter(
        (r) => r.state_po === m.state_po && (r.special ?? 'FALSE') === (m.seat === 'special' ? 'TRUE' : 'FALSE'),
      );
      if (m.status === 'certified') {
        expect(rows.length, m.race_id).toBeGreaterThan(0);
        expect(rows.every((r) => r.unofficial === 'FALSE'), m.race_id).toBe(true);
      } else {
        expect(m.method_note, m.race_id).toMatch(/not marked certified/);
      }
    }
  });

  it('Nebraska special has no statewide reference, so it cannot be certified', () => {
    expect(byId('2024-NE-us-senate-special-gen')!.status).toBe('unofficial');
    expect(refs.some((r) => r.race_id === '2024-NE-us-senate-special-gen')).toBe(false);
  });

  it('a 0.1% error in one county would be caught for a state this phase added', () => {
    const m = byId('2024-OH-us-senate-gen')!;
    const rf = race(m);
    const bad: RaceFile = { ...rf, votes: rf.votes.map((c, k) => (k === 0 ? c.map((v, j) => (j === 0 ? v! + 20_000 : v)) : c)) };
    expect(() => tier2(bad, refs)).toThrow(/Tier 2/);
  });
});

describe('Texas, Connecticut and the cross-check report', () => {
  const doc = read('docs/crosscheck-2024.md');

  it('Texas stays on the Texas Legislative Council and agrees with MEDSL within tolerance', () => {
    const tx = byId('2024-TX-president-gen')!;
    expect(tx.source_ids).toEqual(['tlc-2024']);
    const rf = race(tx);
    const sum = (g: 'D' | 'R') => groupVotes(rf, g).reduce((s, v) => s + v, 0);
    const medsl = (party: string) =>
      pres
        .filter((r) => r.state_po === 'TX' && r.party === party && (r.mode === 'TOTAL' || r.mode === ''))
        .reduce((s, r) => s + Number(r.candidatevotes), 0);
    // TX has TOTAL rows for every county (the early-voting rows are sub-modes), so TOTAL alone is right here.
    for (const [g, party] of [['D', 'DEMOCRAT'], ['R', 'REPUBLICAN']] as const) {
      expect(Math.abs(sum(g) - medsl(party)), g).toBeLessThanOrEqual(Math.max(50, (medsl(party) * 0.05) / 100));
    }
    expect(doc).toContain('## Texas: MEDSL county file vs Texas Legislative Council');
  });

  it('Connecticut: the county file has 8 old counties, none is a unit or used; the races come from the town file', () => {
    const ct = pres.filter((r) => r.state_po === 'CT');
    const fips = new Set(ct.map((r) => r.county_fips!.padStart(5, '0')));
    expect(fips.size).toBe(8);
    const ids = new Set(units.map((u) => u.unit_id));
    for (const f of fips) expect(ids.has(f), f).toBe(false);
    const ctRaces = manifest.races.filter((r) => r.year === 2024 && r.state_po === 'CT' && FEDERAL.has(r.office));
    expect(ctRaces.map((r) => r.race_id).sort()).toEqual(['2024-CT-president-gen', '2024-CT-us-senate-gen']);
    for (const r of ctRaces) expect(r.source_ids).toEqual(['medsl-2024-town']);
    expect(doc).not.toMatch(/CT \(pending\)/);
  });

  it('the report exists, lists every attempted race and every emitted President state against tonmcg', () => {
    expect(existsSync(join(root, 'docs/crosscheck-2024.md'))).toBe(true);
    for (const m of races24) expect(doc, m.race_id).toContain(`| ${m.race_id} |`);
    for (const m of races24.filter((r) => r.office === 'president')) expect(doc).toMatch(new RegExp(`\\| ${m.state_po} \\| \\d+ \\| \\d+ \\| [\\d,]+ \\|`));
    for (const st of [...PRES_PARTIAL]) expect(doc).toMatch(new RegExp(`2024-${st}-president-gen \\| certified \\| no \\| fail`));
    expect(doc).toContain('Kansas City');
    expect(doc).toContain('not tied to a county');
  });

  it('the report is tonmcg-independent data-wise: tonmcg is a cross-check snapshot only', () => {
    const src = json<{ source_id: string; license: string; notes: string }>('data/raw/tonmcg-2024/2026-11-27/SOURCE.json');
    expect(src.notes).toMatch(/Cross-check only/);
    expect(manifest.races.every((r) => !r.source_ids.includes('tonmcg-2024'))).toBe(true);
  });
});

describe('Virginia President (owner-approved as unofficial)', () => {
  it('is emitted as unofficial with the reference disagreement stated, and the report still shows Tier 2 failing', () => {
    const m = byId('2024-VA-president-gen')!;
    expect(m.status).toBe('unofficial');
    expect(m.method_note).toMatch(/1,617 Harris votes/);
    expect(read('docs/crosscheck-2024.md')).toMatch(/2024-VA-president-gen \| unofficial \| yes \| fail/);
  });
});
