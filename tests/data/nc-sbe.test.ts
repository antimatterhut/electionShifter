import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { latestSnapshot } from '../../pipeline/lib/snapshot.ts';
import { readZip } from '../../pipeline/lib/zip.ts';
import type { RaceFile, RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete } from '../../pipeline/validate.ts';

// North Carolina 2026 comes from the State Board of Elections. The community feed it replaced had four counties'
// results rotated among each other, which statewide totals cannot show.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const csv = <T>(p: string) => parse(read(p), { columns: true, skip_empty_lines: true }) as T[];

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  status: string;
  as_of: string;
  source_ids: string[];
  file: string;
  unit_count: number;
  validation: { tier1: string };
}
const manifest = JSON.parse(read('public/data/v1/manifest.json')) as { races: Meta[] };
const mine = manifest.races.filter((r) => r.year === 2026 && r.state_po === 'NC');
const raceFile = (id: string) => JSON.parse(read(`public/data/v1/${mine.find((m) => m.race_id === id)!.file}`)) as RaceFile;
const senate = () => raceFile('2026-NC-us-senate-gen');
const map = csv<RaceMapRow>('data/overrides/race_map.csv').filter((m) => m.year === '2026' && m.state_po === 'NC');

/** Candidate name -> votes in one county. */
function county(race: RaceFile, id: string): Record<string, number | null> {
  const i = race.units.indexOf(id);
  return Object.fromEntries(race.candidates.map((c, k) => [c.name, race.votes[k]![i]!]));
}

describe('North Carolina 2026', () => {
  it('shows each of the four formerly rotated counties its own U.S. Senate votes', () => {
    // Read by hand from the Board's precinct file: Cooper, Whatley, Bray, Dublin.
    const want: [string, string, number, number, number, number][] = [
      ['37111', 'McDowell', 5811, 10126, 282, 184],
      ['37113', 'Macon', 6545, 9258, 297, 177],
      ['37115', 'Madison', 5251, 4880, 211, 168],
      ['37117', 'Martin', 4831, 4167, 125, 64],
    ];
    for (const [id, name, cooper, whatley, bray, dublin] of want) {
      expect(county(senate(), id), name).toEqual({
        'Roy Cooper': cooper,
        'Michael Whatley': whatley,
        'Shannon W. Bray': bray,
        'Michael Dublin': dublin,
      });
    }
  });

  it('has fewer votes in every county than the 2024 presidential election', () => {
    // A midterm county above its presidential turnout is the mark of another county's results.
    const president = JSON.parse(read('public/data/v1/races/2024/NC/2024-NC-president-gen.json')) as RaceFile;
    const race = senate();
    const over = race.units.filter((id, i) => race.total_votes[i]! >= president.total_votes[president.units.indexOf(id)]!);
    expect(over).toEqual([]);
  });

  it('has five unofficial races from the State Board of Elections, complete in all 100 counties', () => {
    expect(mine.map((m) => m.race_id).sort()).toEqual([
      '2026-NC-court-of-appeals-seat-01-gen',
      '2026-NC-court-of-appeals-seat-02-gen',
      '2026-NC-court-of-appeals-seat-03-gen',
      '2026-NC-supreme-court-seat-01-gen',
      '2026-NC-us-senate-gen',
    ]);
    for (const m of mine) {
      expect(m.source_ids, m.race_id).toEqual(['nc-sbe-2026']);
      expect(m.status, m.race_id).toBe('unofficial');
      expect(m.as_of, m.race_id).toBe('2026-11-13');
      expect(m.unit_count, m.race_id).toBe(100);
      expect(m.validation.tier1, m.race_id).toBe('pass');
      expect(() => assertComplete(raceFile(m.race_id)), m.race_id).not.toThrow();
    }
  });

  it('matches the precinct file in every county and candidate, summed here without the pipeline', () => {
    const dir = latestSnapshot(join(root, 'data/raw'), 'nc-sbe-2026');
    const [entry] = readZip(readFileSync(join(dir, map[0]!.source_file)));
    const lines = entry!.data.toString('utf8').split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
    const header = lines[0]!;
    const col = (name: string) => header.indexOf(name);
    const [cCounty, cContest, cChoice, cTotal] = [col('County'), col('Contest Name'), col('Choice'), col('Total Votes')];
    const units = csv<{ unit_id: string; state_po: string; name: string }>('data/crosswalk/units.csv').filter((u) => u.state_po === 'NC');
    const unitId = new Map(units.map((u) => [u.name.toUpperCase(), u.unit_id]));
    for (const m of map) {
      const sums = new Map<string, number>();
      for (const l of lines) {
        if (l[cContest] !== m.source_contest) continue;
        const key = `${unitId.get(l[cCounty]!)}|${l[cChoice]}`;
        sums.set(key, (sums.get(key) ?? 0) + Number(l[cTotal]));
      }
      expect(sums.size, m.race_id).toBeGreaterThanOrEqual(200);
      const race = raceFile(m.race_id);
      for (const id of race.units) {
        let named = 0;
        for (const [name, votes] of Object.entries(county(race, id))) {
          expect(votes, `${m.race_id} ${id} ${name}`).toBe(sums.get(`${id}|${name}`));
          named += votes!;
        }
        const all = [...sums].filter(([k]) => k.startsWith(`${id}|`)).reduce((s, [, v]) => s + v, 0);
        expect(named + race.other_votes[race.units.indexOf(id)]!, `${m.race_id} ${id} total`).toBe(all);
      }
    }
  });
});
