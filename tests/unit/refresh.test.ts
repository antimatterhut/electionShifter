import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addChangelogEntry,
  feedAsOf,
  parseRefreshArgs,
  raceDiff,
  reportMarkdown,
  setAsOf,
  snapshotName,
} from '../../pipeline/refresh.ts';
import type { RaceFile } from '../../pipeline/types.ts';
import { lastUpdated } from '../../src/domain/races.ts';

const fixture = (name: string) => readFileSync(`tests/fixtures/refresh/${name}`, 'utf8').replace(/\r\n/g, '\n');
const before = JSON.parse(fixture('before.json')) as RaceFile;
const after = JSON.parse(fixture('after.json')) as RaceFile;

describe('changed-data report', () => {
  const diffs = [
    raceDiff('2026-ZZ-auditor-gen', before, before),
    raceDiff('2026-ZZ-governor-gen', before, after),
    raceDiff('2026-ZZ-treasurer-gen', before, null),
  ];

  it('matches the fixture: statewide lines, changed units, removed and unchanged races', () => {
    const report = reportMarkdown(
      { source_id: 'pushbuild-2026', state: 'ZZ', date: '2026-12-10', snapshot: '2026-12-10', previousSnapshot: '2026-11-06', commit: 'bbbb', previousCommit: 'aaaa', asOf: '2026-12-09', previousAsOf: ['2026-11-06'] },
      diffs,
      new Map([['2026-ZZ-treasurer-gen', 'Not emitted: Tier 1 FAILED.']]),
      new Map([['99003', 'Beta']]),
    );
    expect(report).toBe(fixture('report.md'));
  });

  it('sorts units by the largest change and counts those not listed', () => {
    const units = ['1', '2', '3', '4', '5', '6', '7'];
    const make = (bump: number): RaceFile => ({
      ...before,
      units,
      votes: [units.map((_, i) => 10 + bump * i), units.map(() => 1)],
      other_votes: units.map(() => 0),
      total_votes: units.map((_, i) => 11 + bump * i),
    });
    const d = raceDiff('r', make(0), make(5));
    expect(d.units.map((u) => u.unit_id)).toEqual(['7', '6', '5', '4', '3', '2']);
    const text = reportMarkdown({ source_id: 's', state: 'ZZ', date: 'd', snapshot: 'n', previousSnapshot: 'p', commit: null, previousCommit: null, asOf: 'a', previousAsOf: ['b'] }, [d], new Map(), new Map(), ['2026-YY-x-gen']);
    expect(text).toContain('6 units have changed values');
    expect(text).toContain('- and 1 more');
    expect(text).toContain('races outside this refresh changed too:** 2026-YY-x-gen');
    expect(text).not.toContain('Upstream commit');
  });

  it('treats a missing value as missing, not zero, and an appearing unit as a change', () => {
    const gap: RaceFile = { ...before, votes: [[null, 2000, 30], before.votes[1]!] };
    const d = raceDiff('r', gap, before);
    expect(d.kind).toBe('changed');
    expect(d.units).toEqual([{ unit_id: '99001', changes: ['Cand A missing to 100'], size: 100 }]);
    expect(raceDiff('r', null, before).kind).toBe('added');
    expect(raceDiff('r', before, structuredClone(before)).kind).toBe('unchanged');
  });

  it('puts the newest entry first and keeps the introduction', () => {
    const intro = '# Data changelog\n\nWhat changed.\n';
    const one = addChangelogEntry(intro, '## first\n\n- a\n');
    const two = addChangelogEntry(one, '## second\n\n- b\n');
    expect(two).toBe('# Data changelog\n\nWhat changed.\n\n## second\n\n- b\n\n## first\n\n- a\n');
  });
});

describe('refresh helpers', () => {
  it('dates feed results by the newest row, in US Eastern time', () => {
    const head = 'state,votes,sourceUpdatedAt,fetchedAt\n';
    expect(feedAsOf(`${head}TX,1,,2026-11-07T04:35:26+00:00\n`)).toBe('2026-11-06');
    expect(feedAsOf(`${head}TX,1,2026-12-09T20:00:00Z,2026-12-20T00:00:00Z\nTX,2,,2026-12-01T00:00:00Z\n`)).toBe('2026-12-09');
    expect(() => feedAsOf(`${head}TX,1,,\n`)).toThrow(/--as-of/);
  });

  it('names the snapshot by date, with a letter when that name is taken, and never before the latest', () => {
    expect(snapshotName('nowhere', '2026-12-10', '2026-11-27b')).toBe('2026-12-10');
    expect(snapshotName('nowhere', '2026-11-27', '2026-11-27b')).toBe('2026-11-27c');
    expect(() => snapshotName('nowhere', '2026-11-01', '2026-11-27')).toThrow(/dated on or after/);
  });

  it('changes only as_of on the chosen rows, keeping every other line byte for byte', () => {
    const text = 'source_id,race_id,as_of,note\ns,a,2026-11-06,"one, two ""q"""\ns,b,2026-11-06,"needless"\n';
    const out = setAsOf(text, new Set(['a']), '2026-12-09');
    expect(out).toBe('source_id,race_id,as_of,note\ns,a,2026-12-09,"one, two ""q"""\ns,b,2026-11-06,"needless"\n');
    expect(setAsOf(text, new Set(['a']), '2026-11-06')).toBe(text);
  });

  it('reads the command-line options and rejects anything else', () => {
    expect(parseRefreshArgs(['--source', 'pushbuild-2026', '--state', 'TX'])).toEqual({ source: 'pushbuild-2026', state: 'TX' });
    expect(() => parseRefreshArgs([])).toThrow(/--source is required/);
    expect(() => parseRefreshArgs(['pushbuild-2026', 'TX'])).toThrow(/usage/);
    expect(() => parseRefreshArgs(['--source', '--state'])).toThrow(/usage/);
  });

  it('shows the newest as-of date as "last updated"', () => {
    expect(lastUpdated([{ as_of: '2026-11-06' }, { as_of: '2026-02-25' }])).toBe('2026-11-06');
    expect(lastUpdated([])).toBeNull();
  });
});
