import { readFileSync, statSync } from 'node:fs';
import { feature } from 'topojson-client';
import { describe, expect, it } from 'vitest';
import { mustDisclose, nationalTotals, selectRaces, type CoverageNote } from '../../src/domain/mosaic.ts';
import type { RaceFile, RaceMeta } from '../../src/domain/types.ts';
import { parseUnitsCsv } from '../../pipeline/geo.ts';

const V1 = 'public/data/v1';
const json = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const manifest = json<{ races: RaceMeta[]; coverage: CoverageNote[] }>(`${V1}/manifest.json`);
const units = parseUnitsCsv(readFileSync('data/crosswalk/units.csv', 'utf8'));
const states = [...new Set(units.map((u) => u.state_po))];
const fileOf = (m: RaceMeta) => json<RaceFile>(`${V1}/${m.file}`);

describe('national geometry', () => {
  const topo = json<any>(`${V1}/geo/national.topo.json`);

  it('has exactly one shape for every mapped unit of every state and DC', () => {
    const got = (topo.objects.counties.geometries as { id: string; type: string | null }[]).map((g) => g.id).sort();
    const want = units.filter((u) => u.geo_key !== '').map((u) => u.geo_key).sort();
    expect(states).toHaveLength(51);
    expect(got).toEqual(want);
    const fc = feature(topo, topo.objects.counties) as unknown as GeoJSON.FeatureCollection;
    expect(fc.features.filter((f) => f.geometry === null)).toEqual([]);
  });

  it('stays small enough to load quickly', () => {
    expect(statSync(`${V1}/geo/national.topo.json`).size).toBeLessThan(900_000);
  });
});

describe('national selection over the published data', () => {
  for (const [mode, prefer] of [['president', 'senate'], ['mosaic', 'senate'], ['mosaic', 'governor']] as const) {
    it(`${mode} (${prefer} first): every state has a race or a written reason`, () => {
      const picks = selectRaces(mode, manifest.races, states, manifest.coverage, prefer);
      expect(picks).toHaveLength(51);
      for (const p of picks) {
        if (p.race === null) expect(p.reason, p.state).toBeTruthy();
        else {
          expect(p.race.year).toBe(mode === 'president' ? 2024 : 2026);
          expect(p.race.state_po).toBe(p.state);
        }
      }
    });
  }

  it('mosaic follows the rule against the manifest, with both toggle states', () => {
    for (const prefer of ['senate', 'governor'] as const) {
      for (const p of selectRaces('mosaic', manifest.races, states, manifest.coverage, prefer)) {
        const offices = new Set(manifest.races.filter((r) => r.state_po === p.state && r.year === 2026 && r.stage === 'gen').map((r) => r.office));
        const first = prefer === 'senate' ? 'us-senate' : 'governor';
        const second = prefer === 'senate' ? 'governor' : 'us-senate';
        const want = offices.has(first) ? first : offices.has(second) ? second : null;
        expect(p.race?.office ?? null, `${p.state} ${prefer}`).toBe(want);
      }
    }
  });

  it('Minnesota shows its U.S. Senate race when Senate is first and Governor when Governor is first', () => {
    const shown = (prefer: 'senate' | 'governor') => selectRaces('mosaic', manifest.races, ['MN'], manifest.coverage, prefer)[0]!.race?.race_id;
    expect(shown('senate')).toBe('2026-MN-us-senate-gen');
    expect(shown('governor')).toBe('2026-MN-governor-gen');
  });

  it('President totals equal a separate recount of every race file', () => {
    const picks = selectRaces('president', manifest.races, states, manifest.coverage, 'senate');
    const files = new Map(picks.flatMap((p) => (p.race === null ? [] : [[p.state, fileOf(p.race)] as const])));
    let d = 0;
    let r = 0;
    let t = 0;
    for (const f of files.values()) {
      f.units.forEach((_, i) => {
        const side = f.candidates.map((c) => c.aligned ?? c.group);
        if (f.total_votes[i] === null || side.some((s, c) => (s === 'D' || s === 'R') && f.votes[c]![i] === null)) return;
        t += f.total_votes[i]!;
        side.forEach((s, c) => {
          if (s === 'D') d += f.votes[c]![i]!;
          if (s === 'R') r += f.votes[c]![i]!;
        });
      });
    }
    const totals = nationalTotals('president', picks, files)!;
    expect({ d: totals.d, r: totals.r, t: totals.t }).toEqual({ d, r, t });
    expect(totals.states).toHaveLength(files.size);
    expect(totals.excluded).toEqual(picks.filter((p) => p.race === null).map((p) => p.state));
  });

  it('every shown race with an owner-chosen alignment is disclosed in pictures', () => {
    const picks = selectRaces('mosaic', manifest.races, states, manifest.coverage, 'senate');
    const files = new Map(picks.flatMap((p) => (p.race === null ? [] : [[p.state, fileOf(p.race)] as const])));
    const aligned = [...files].filter(([, f]) => f.candidates.some((c) => c.aligned !== null)).map(([s]) => s);
    expect(aligned.length).toBeGreaterThan(0);
    const disclosed = mustDisclose(picks, files).map((p) => p.state);
    for (const s of aligned) expect(disclosed).toContain(s);
    // Alaska counts first choices.
    expect(disclosed).toContain('AK');
  });
});
