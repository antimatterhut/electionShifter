import { describe, expect, it } from 'vitest';
import { headToHeadSummary } from '../../src/domain/totals.ts';
import { unitNoun } from '../../src/domain/states.ts';
import { scaleFor } from '../../src/domain/view.ts';
import { parseUrlState } from '../../src/domain/urlState.ts';
import type { RaceFile } from '../../src/domain/types.ts';
import { disclosure, type GroupSummary } from '../../src/ui/groups.ts';
import { legendModel } from '../../src/ui/legend.ts';
import { coverageText } from '../../src/ui/totals.ts';
import { buildExportSvg, EXPORT_H } from '../../src/ui/export.ts';

const race = (units: string[], dem: number[], rep: number[]): RaceFile =>
  ({
    schema_version: 1,
    race_id: 'x',
    units,
    candidates: [
      { candidate_id: 'd', name: 'D', party: 'DEM', group: 'D', aligned: null },
      { candidate_id: 'r', name: 'R', party: 'REP', group: 'R', aligned: null },
    ],
    votes: [dem, rep],
    other_votes: units.map(() => 0),
    total_votes: units.map((_, i) => dem[i]! + rep[i]!),
  }) as RaceFile;

const IDS = ['02999', '02H01', '02H02'];
const withLoose = race(IDS, [9, 10, 1], [1, 2, 8]);
const noLoose = race(IDS.slice(1), [10, 1], [2, 8]);

describe('a state mapped by district', () => {
  it('counts only mapped units as won; unassigned votes still count in the totals', () => {
    const s = headToHeadSummary(withLoose, withLoose, { candA: 'd', candB: 'r' }, IDS)!;
    expect(s.d.votes).toBe(20);
    expect(s.d.counties + s.r.counties + s.ties).toBe(2);
  });

  it('says which units the totals cover, and whether unassigned votes are in them', () => {
    const noun = unitNoun('AK');
    expect(coverageText(withLoose, withLoose, IDS, noun)).toBe('All 2 districts counted. Votes not assigned to a district are included.');
    expect(coverageText(withLoose, noLoose, IDS, noun)).toBe(
      'All 2 districts counted. Votes not assigned to a district are left out because only one of the races reports them.',
    );
    expect(coverageText(noLoose, noLoose, IDS, noun)).toBe('All 2 districts counted.');
    expect(coverageText(noLoose, race(['02H01'], [1], [1]), IDS.slice(1))).toBe('Counted over the 1 of 2 counties with data in both races.');
  });

  it('uses "district" in the group disclosure, legend and link notices', () => {
    const s = { used: ['02H01'], requested: ['02H01', '02H02'], missing: ['02H02'] } as unknown as GroupSummary;
    expect(disclosure(s, unitNoun('AK'))).toBe('1 of 2 districts have data in both races.');
    const m = legendModel('candidate_change_raw', scaleFor('candidate_change_raw', [1]), 'total', 'A', 'B', { a: 'X', b: 'Y' }, unitNoun('AK'));
    expect(m.who).toMatch(/^Green districts: .*Purple districts: /);
    const parsed = parseUrlState('?g=nope', { races: [], units: [], states: ['AK'], defaults: { a: 'a', b: 'b', state: 'AK' } });
    expect(parsed.notices.join(' ')).toContain('invalid or repeated district id');
  });
});

describe('PNG footer with long method notes', () => {
  it('keeps the status line and the share link inside the image', () => {
    const note = 'A long method note about how these votes were counted. '.repeat(10);
    const url = `https://antimatterhut.github.io/electionShifter/?v=1&${'g=02H01,'.repeat(30)}`;
    const svg = buildExportSvg({
      title: 'T',
      subtitle: 'S',
      statusText: 'UNOFFICIAL as of 2026-11-23',
      unofficial: true,
      mapMarkup: '',
      legend: null,
      blockedMessage: null,
      races: { a: 'A', b: 'B' },
      sources: [`A: ${note}`, `B: ${note}`],
      url,
    });
    const foot = svg.slice(svg.indexOf('id="x-footer"'));
    const ys = [...foot.matchAll(/<text x="40" y="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(ys.length).toBeGreaterThan(3);
    expect(Math.max(...ys)).toBeLessThanOrEqual(EXPORT_H - 6);
    expect(foot).toContain('Status: UNOFFICIAL as of 2026-11-23');
    expect(foot).toContain('how these votes were counted');
  });
});
