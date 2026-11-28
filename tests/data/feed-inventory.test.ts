import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { latestSnapshot } from '../../pipeline/lib/snapshot.ts';
import type { RaceMapRow } from '../../pipeline/types.ts';

// Every statewide candidate contest in the 2026 feed has a race. Found by hand mapping alone, one was missed.

const root = process.cwd();
const csv = <T>(path: string) => parse(readFileSync(path, 'utf8'), { columns: true, skip_empty_lines: true }) as T[];
const map = csv<RaceMapRow>(join(root, 'data/overrides/race_map.csv'));
const dir = latestSnapshot(join(root, 'data/raw'), 'pushbuild-2026');

/** A choice that answers a question and is not a person. */
const ANSWER = /^(yes|no|for|against|bonds|retain|do not retain|approve|reject|be retained|estimated blanks)\b/i;
const WRITE_IN = /\bwrite[- ]?ins?\b/i;

/** Statewide contests whose choices are not caught by the patterns above and are not candidate races (D-069). */
const NOT_CANDIDATE_CONTESTS: Record<string, RegExp> = {
  'ar.csv': /^ISSUE NO\. \d+$/, // ballot measures: the choices repeat the measure's name
  'id.csv': /^Advisory Question:/, // a vote on which firearm to name, not an election
};

interface Row {
  level: string;
  county: string;
  contest: string;
  candidate: string;
}

/** Contests where one named candidate has rows in at least 95% of the state's counties (county offices do not). */
function statewideContests(rows: Row[]): string[] {
  const county = rows.filter((r) => r.level === 'county' && r.county.trim() !== '');
  const all = new Set(county.map((r) => r.county)).size;
  const reach = new Map<string, Map<string, Set<string>>>();
  for (const r of county) {
    const name = r.candidate.trim();
    if (WRITE_IN.test(name) || ANSWER.test(name)) continue;
    const contest = reach.get(r.contest) ?? new Map<string, Set<string>>();
    reach.set(r.contest, contest);
    contest.set(name, (contest.get(name) ?? new Set<string>()).add(r.county));
  }
  return [...reach].filter(([, names]) => [...names.values()].some((c) => c.size >= all * 0.95)).map(([contest]) => contest);
}

describe('2026 feed inventory', () => {
  it('has a race_map row for every statewide candidate contest in every feed file', () => {
    const unmapped: string[] = [];
    const files = readdirSync(dir).filter((f) => f.endsWith('.csv')).sort();
    expect(files.length).toBeGreaterThan(20);
    let found = 0;
    for (const file of files) {
      // North Carolina is built from the State Board of Elections, which uses the same contest names (D-106).
      const mine = (m: RaceMapRow) => (file === 'nc.csv' ? m.source_id === 'nc-sbe-2026' : m.source_id === 'pushbuild-2026' && m.source_file === file);
      const mapped = new Set(map.filter(mine).map((m) => m.source_contest));
      // Alaska is built from the Division of Elections file, not the feed (D-073).
      if (file === 'ak.csv') continue;
      for (const contest of statewideContests(csv<Row>(join(dir, file)))) {
        if (NOT_CANDIDATE_CONTESTS[file]?.test(contest)) continue;
        found++;
        if (!mapped.has(contest)) unmapped.push(`${file}: ${contest}`);
      }
    }
    // Guard against a rule so narrow that it finds nothing to check.
    expect(found).toBeGreaterThan(90);
    expect(unmapped).toEqual([]);
  }, 120_000);
});
