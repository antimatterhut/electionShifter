import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { aggregateUnits } from '../../src/domain/aggregate.ts';
import { margin } from '../../src/domain/metrics.ts';
import type { RaceFile } from '../../src/domain/types.ts';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const manifest = JSON.parse(read('public/data/v1/manifest.json')) as {
  races: { race_id: string; file: string; has_dem: boolean; has_rep: boolean; method_note: string | null }[];
};
const meta = (id: string) => manifest.races.find((r) => r.race_id === id)!;
const race = (id: string) => JSON.parse(read(`public/data/v1/${meta(id).file}`)) as RaceFile;
const approved = () => parse(read('data/overrides/alignment.csv'), { columns: true, skip_empty_lines: true }) as Record<string, string>[];

/** The owner's list (2026-11-27): the one candidate counted on the Democratic side in each race. */
const DEMOCRATIC_SIDE: Record<string, string> = {
  '2024-NE-us-senate-gen': 'dan-osborn',
  '2024-VT-us-senate-gen': 'bernie-sanders',
  '2026-ID-us-senate-gen': 'todd-achilles',
  '2026-MT-us-senate-gen': 'seth-bodnar',
  '2026-NE-us-senate-gen': 'dan-osborn',
  '2026-SD-us-senate-gen': 'brian-l-bengs',
};

describe('owner-approved alignment in the built data', () => {
  it('holds exactly the approved races, and Montana’s Democratic nominee on neither side', () => {
    const rows = approved().map((r) => `${r.race_id} ${r.candidate_id} ${r.aligned}`).sort();
    expect(rows).toEqual(
      [...Object.entries(DEMOCRATIC_SIDE).map(([r, c]) => `${r} ${c} D`), '2026-MT-us-senate-gen alani-bankhead O'].sort(),
    );
    const built = manifest.races.flatMap((m) => race(m.race_id).candidates.filter((c) => c.aligned !== null).map((c) => `${m.race_id} ${c.candidate_id} ${c.aligned}`));
    expect(built.sort()).toEqual(rows);
  });

  it('each race has a D-R contest with only that candidate’s votes on the Democratic side, and says so', () => {
    for (const [id, candidate] of Object.entries(DEMOCRATIC_SIDE)) {
      const r = race(id);
      const k = r.candidates.findIndex((c) => c.candidate_id === candidate);
      const own = r.votes[k]!.reduce<number>((s, v) => s + v!, 0);
      expect(aggregateUnits(r, r.units).totals!.d, id).toBe(own);
      expect([meta(id).has_dem, meta(id).has_rep], id).toEqual([true, true]);
      expect(meta(id).method_note, id).toContain('counts on the Democratic side');
      expect(r.candidates[k]!.party, id).not.toBe('DEM'); // the source's label stays
    }
  });

  it('Montana: the margin is the independent against the Republican', () => {
    const r = race('2026-MT-us-senate-gen');
    const t = aggregateUnits(r, r.units).totals!;
    expect([t.d, t.r, t.t]).toEqual([184574, 235693, 489269]);
    expect(margin(t).value).toBeCloseTo(-10.45, 2);
    expect(meta('2026-MT-us-senate-gen').method_note).toContain('counts on neither side');
  });
});

describe('major parties under other spellings', () => {
  it('no candidate listed as DEMOCRATIC, DFL, GOP or similar is grouped as other', () => {
    const wrong = manifest.races.flatMap((m) =>
      race(m.race_id).candidates.filter((c) => /^(DEM|REP|GOP|DFL)/i.test(c.party) && c.group !== 'D' && c.group !== 'R').map((c) => `${m.race_id} ${c.party}`),
    );
    expect(wrong).toEqual([]);
  });

  it('the races that were affected now have both sides', () => {
    for (const id of [
      '2024-WA-us-senate-gen', '2026-AR-governor-gen', '2026-AR-secretary-of-state-gen', '2026-AR-us-senate-gen', '2026-MD-attorney-general-gen',
      '2026-MD-comptroller-gen', '2026-MD-governor-gen', '2026-MN-attorney-general-gen', '2026-MN-auditor-gen', '2026-MN-governor-gen', '2026-MN-secretary-of-state-gen',
    ]) {
      expect([meta(id).has_dem, meta(id).has_rep], id).toEqual([true, true]);
    }
  });
});
