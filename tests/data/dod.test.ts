// Definition of Done checks on the published data (docs/V1_AUDIT.md). They hold before and after a refresh or a
// certification.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commonUnits } from '../../src/domain/aggregate.ts';
import { raceLabel } from '../../src/domain/races.ts';
import { METRIC_IDS, metricValue, notComparable } from '../../src/domain/view.ts';
import type { RaceFile, RaceMeta } from '../../src/domain/types.ts';

const json = (p: string) => JSON.parse(readFileSync(`public/data/v1/${p}`, 'utf8'));
const manifest = json('manifest.json') as { races: RaceMeta[]; coverage: { year: number; state_po: string; state: string; note: string }[] };
const units = json('units.json') as { unit_id: string; state_po: string }[];
const files = new Map(manifest.races.map((r) => [r.race_id, json(r.file) as RaceFile]));
const states = [...new Set(units.map((u) => u.state_po))].sort();

describe('comparisons', () => {
  it('gives every pair of races in a state a drawable view, or says why not, for every metric', () => {
    const blank: string[] = [];
    for (const st of states) {
      const ids = units.filter((u) => u.state_po === st).map((u) => u.unit_id);
      const races = manifest.races.filter((r) => r.state_po === st);
      for (const A of races) {
        for (const B of races) {
          const a = files.get(A.race_id)!;
          const b = files.get(B.race_id)!;
          if (commonUnits(a, b, ids).length === 0) blank.push(`${A.race_id} ${B.race_id}: no shared units`);
          for (const metric of METRIC_IDS) {
            const spec = { metric, basis: 'total' as const, which: 'B' as const, candA: null, candB: null };
            if (notComparable(spec, a, b, raceLabel(A), raceLabel(B)) !== null) continue;
            if (!ids.some((id) => metricValue(spec, a, b, id).value !== null)) blank.push(`${A.race_id} ${B.race_id} ${metric}`);
          }
        }
      }
    }
    expect(blank).toEqual([]);
  }, 60_000);
});

describe('coverage', () => {
  it('has 50 states and DC, each with a race or a written reason for having none', () => {
    expect(states).toHaveLength(51);
    for (const st of states) {
      for (const year of [2024, 2026]) {
        if (manifest.races.some((r) => r.state_po === st && r.year === year)) continue;
        const reasons = manifest.coverage.filter((c) => c.state_po === st && c.year === year && c.state !== 'ok' && c.note !== '');
        expect(reasons.length, `${st} ${year}`).toBeGreaterThan(0);
      }
    }
  });

  it('writes no note to the reader that is addressed to the project instead', () => {
    expect(manifest.coverage.filter((c) => /architect|MASTER_PLAN|Phase \d/i.test(c.note))).toEqual([]);
  });
});

describe('accuracy', () => {
  it('marks every certified race as passing the independent total check, and every unofficial race as pending', () => {
    for (const r of manifest.races) {
      expect(r.validation.tier2, r.race_id).toBe(r.status === 'certified' ? 'pass' : 'pending');
    }
  });

  it('lists every unofficial race, and which of them have no statewide total check at all', () => {
    const doc = readFileSync('docs/unofficial-races.md', 'utf8');
    const rows = new Map([...doc.matchAll(/^\| (\d{4}-\S+) \| [\d-]+ \| (\w+) \| (\w+) \|$/gm)].map((m) => [m[1]!, [m[2], m[3]]]));
    const unofficial = manifest.races.filter((r) => r.status === 'unofficial');
    expect([...rows.keys()]).toEqual(unofficial.map((r) => r.race_id).sort());
    for (const r of unofficial) expect(rows.get(r.race_id), r.race_id).toEqual([r.validation.tier1, r.validation.tier2]);
    const unchecked = unofficial.filter((r) => r.validation.tier1 !== 'pass').length;
    expect(doc).toContain(`${unofficial.length} of ${manifest.races.length} races are unofficial.`);
    expect(doc).toContain(`${unchecked} of them have no statewide total check at all (Tier 1 \`na\`).`);
  });
});

describe('a fresh checkout', () => {
  // npm test compares the generated files byte for byte, so Git must not rewrite their line endings on Windows.
  it('keeps LF line endings on every generated file outside the data folders', () => {
    const docs = ['crosscheck-2024', 'coverage-2026', 'coverage-2024-statewide', 'unofficial-races'].map((n) => `docs/${n}.md`);
    const attrs = execFileSync('git', ['check-attr', 'eol', '--', ...docs], { encoding: 'utf8' }).trim().split(/\r?\n/);
    expect(attrs).toEqual(docs.map((d) => `${d}: eol: lf`));
  });
});
