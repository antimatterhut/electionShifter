import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildAll, writeAll } from '../../pipeline/build.ts';
import { writePrecinctRaceMap, MEDSL_PRECINCT_SOURCE_ID } from '../../pipeline/fetch/medsl-precinct.ts';
import { verifySnapshot, type SourceJson } from '../../pipeline/lib/hash.ts';
import { latestSnapshot, writeSnapshot } from '../../pipeline/lib/snapshot.ts';
import { refresh, type RefreshDeps } from '../../pipeline/refresh.ts';
import { REFERENCE_COLUMNS } from '../../pipeline/sources/medsl.ts';
import type { RaceFile, RaceMapRow } from '../../pipeline/types.ts';
import { pinnedMeta, pinnedRace, pinnedRows } from '../pinned.ts';

// Phase 19: refresh and certification, exercised on temporary copies of the repository. Only the named races are
// built (the real per-race code of the pipeline); the full build is covered by the verify step. The copies are put in
// a fixed starting state (these snapshots, the pinned Texas rows, no hand-entered Texas 2026 totals), so the tests
// still hold after the real data has been refreshed or certified.

// Each step parses real feed files; under the full suite one takes several seconds.
vi.setConfig({ testTimeout: 120_000 });

const root = process.cwd();
const FEED = 'pushbuild-2026';
const SENATE = '2026-TX-us-senate-gen';
const MAP = 'data/overrides/race_map.csv';
const REFS = 'data/reference/statewide_totals.csv';
const SHA = 'a'.repeat(40);
const isTexasFeed = (m: RaceMapRow) => m.source_id === FEED && m.state_po === 'TX';
const SNAPSHOTS: Record<string, string> = { [FEED]: '2026-11-27b', 'ky-sbe-2026': '2026-11-27', 'medsl-countypres': '2026-11-27', [MEDSL_PRECINCT_SOURCE_ID]: '2026-11-27' };
const snapshotPath = (source: string) => join(root, 'data/raw', source, SNAPSHOTS[source]!);

const copies: string[] = [];
afterAll(() => copies.forEach((c) => rmSync(c, { recursive: true, force: true })));

/** A temporary repository holding what a build of the races of `sources` reads. */
function makeCopy(sources: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'es-refresh-'));
  copies.push(dir);
  for (const p of ['data/crosswalk', 'data/overrides', 'data/reference']) cpSync(join(root, p), join(dir, p), { recursive: true });
  for (const source of sources) cpSync(snapshotPath(source), join(dir, 'data/raw', source, SNAPSHOTS[source]!), { recursive: true });
  // Texas rows as pinned, and no Texas 2026 totals.
  const map = readFileSync(join(dir, MAP), 'utf8').split('\n');
  const pinned = new Map(readFileSync(join(root, 'tests/fixtures/pinned/race_map.csv'), 'utf8').replace(/\r/g, '').split('\n').slice(1).filter(Boolean).map((l) => [l.split(',2')[0]!, l]));
  writeFileSync(join(dir, MAP), map.map((l) => pinned.get(l.split(',2')[0]!) ?? l).join('\n'));
  writeFileSync(join(dir, REFS), readFileSync(join(dir, REFS), 'utf8').split('\n').filter((l) => !l.startsWith('2026-TX-')).join('\n'));
  return dir;
}

/** Writes the published files of the starting state, as the site would hold them. */
async function publish(dir: string, only: (m: RaceMapRow) => boolean): Promise<void> {
  writeAll(dir, await buildAll(dir, only));
}

const read = (dir: string, p: string) => readFileSync(join(dir, p), 'utf8');
const rows = (dir: string) => parse(read(dir, MAP), { columns: true }) as RaceMapRow[];
const latestFeed = (dir: string) => latestSnapshot(join(dir, 'data/raw'), FEED);
const feedText = (dir: string) => readFileSync(join(latestFeed(dir), 'tx.csv'), 'utf8');
const raceFile = (dir: string, id: string) => JSON.parse(read(dir, `public/data/v1/races/${id.slice(0, 4)}/TX/${id}.json`)) as RaceFile;
const total = (r: RaceFile, name: string) => r.votes[r.candidates.findIndex((c) => c.name.toUpperCase().includes(name))]!.reduce<number>((s, v) => s + v!, 0);

/** The feed file with `add` votes put on one candidate in the given rows of the U.S. Senate contest. */
function bump(text: string, add: number, where: (level: string, county: string) => boolean): string {
  const header = text.slice(0, text.indexOf('\n')).replace(/\r$/, '').split(',');
  const col = (n: string) => header.indexOf(n);
  let hit = 0;
  const out = text.split('\n').map((line, i) => {
    if (i === 0 || line === '') return line;
    const f = (parse(line, { relax_column_count: true }) as string[][])[0]!;
    if (f[col('contest')] !== 'U. S. SENATOR' || !/talarico/i.test(f[col('candidate')]!) || !where(f[col('level')]!, f[col('county')]!)) return line;
    f[col('votes')] = String(Number(f[col('votes')]) + add);
    hit++;
    return f.map((v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',');
  });
  if (hit === 0) throw new Error('no row changed');
  return out.join('\n');
}
const collinAndState = (level: string, county: string) => level === 'state' || /^collin( county)?$/i.test(county.trim()) /* not Collingsworth */;

const deps = (text: string): Partial<RefreshDeps> => ({
  download: async () => new TextEncoder().encode(text),
  latestCommit: async () => SHA,
  build: (r) => buildAll(r, isTexasFeed),
});

describe('data:refresh', () => {
  const dir = makeCopy([FEED]);
  beforeAll(() => publish(dir, isTexasFeed), 120_000);
  const previous = latestFeed(dir);
  const mapBefore = read(dir, MAP);
  const options = { source: FEED, state: 'TX', date: '2026-12-10', asOf: '2026-12-09' };
  const state = () => ({ snapshots: readdirSync(join(dir, 'data/raw', FEED)), map: read(dir, MAP), log: existsSync(join(dir, 'docs/CHANGELOG-DATA.md')) });

  const pristine = state();

  it('writes nothing when the upstream file is unchanged', async () => {
    const result = await refresh(dir, options, deps(feedText(dir)));
    expect(result).toMatchObject({ changed: false });
    expect(state()).toEqual(pristine);
  });

  it('changes nothing when the new data does not build', async () => {
    const broken = feedText(dir).replaceAll(',Collin,', ',Collinn,').replaceAll(',COLLIN,', ',COLLINN,').replaceAll(',Collin County,', ',Collinn County,');
    expect(broken).not.toBe(feedText(dir));
    await expect(refresh(dir, options, deps(broken))).rejects.toThrow(/nothing was changed[\s\S]*Unmatched/);
    expect(state()).toEqual(pristine);
  });

  it('refuses results older than the ones on the site, and unknown sources and states', async () => {
    const newer = deps(bump(feedText(dir), 100, collinAndState));
    await expect(refresh(dir, { ...options, asOf: '2026-11-01' }, newer)).rejects.toThrow(/older than the current/);
    await expect(refresh(dir, { source: FEED, state: 'ZZ' }, newer)).rejects.toThrow(/no race/);
    await expect(refresh(dir, { source: FEED }, newer)).rejects.toThrow(/--state is required/);
    await expect(refresh(dir, { source: 'tlc-2024', state: 'TX' }, newer)).rejects.toThrow(/No refresh for source/);
    await expect(refresh(dir, { ...options, asOf: '12/09/2026' }, newer)).rejects.toThrow(/not a date/);
    expect(state()).toEqual(pristine);
  });

  it('adds a new snapshot, rebuilds, dates the refreshed races and reports the vote differences', async () => {
    const was = total(raceFile(dir, SENATE), 'TALARICO');
    const result = await refresh(dir, options, deps(bump(feedText(dir), 100, collinAndState)));
    if (!result.changed) throw new Error('expected a change');

    // The new snapshot is complete and verifiable; only tx.csv differs; the previous one is untouched.
    expect(basename(result.snapshot)).toBe('2026-12-10');
    expect(verifySnapshot(result.snapshot)).toEqual([]);
    expect(verifySnapshot(previous)).toEqual([]);
    const now = JSON.parse(readFileSync(join(result.snapshot, 'SOURCE.json'), 'utf8')) as SourceJson;
    const then = JSON.parse(readFileSync(join(previous, 'SOURCE.json'), 'utf8')) as SourceJson;
    expect(now.upstream_commit).toBe(SHA);
    expect(now.files.map((f) => f.path)).toEqual(then.files.map((f) => f.path));
    now.files.forEach((f, i) => {
      const same = f.path !== 'tx.csv';
      expect(f.sha256 === then.files[i]!.sha256, f.path).toBe(same);
      if (same) expect(now.urls[i]).toBe(then.urls[i]);
      else expect(now.urls[i]).toContain(`/${SHA}/data/tx.csv`);
    });

    // Only the Texas feed rows got the new date.
    const old = parse(mapBefore, { columns: true }) as RaceMapRow[];
    rows(dir).forEach((m, i) => expect(m, m.race_id).toEqual(isTexasFeed(m) ? { ...old[i]!, as_of: '2026-12-09' } : old[i]!));

    expect(total(raceFile(dir, SENATE), 'TALARICO')).toBe(was + 100);
    expect(result.report).toContain('1 changed, 17 unchanged');
    expect(result.report).toContain('+100');
    expect(result.report).toContain('1 unit has changed values');
    expect(result.report).toContain('Collin (48085)');
    expect(read(dir, 'docs/CHANGELOG-DATA.md')).toContain(result.report.trim());
    // Golden values stay with the pinned snapshot.
    expect(total(pinnedRace(SENATE), 'TALARICO')).toBe(5_444_982);
  });

  it('says so when a race leaves the map, and removes its old file', async () => {
    // Counties no longer add up to the statewide row: an unofficial feed race becomes partial.
    const result = await refresh(dir, { ...options, date: '2026-12-11', asOf: '2026-12-10' }, deps(bump(feedText(dir), 50_000, (level) => level === 'state')));
    if (!result.changed) throw new Error('expected a change');
    expect(result.report).toContain(`NO LONGER ON THE MAP: ${SENATE}.** Not emitted: Tier 1`);
    expect(existsSync(join(dir, `public/data/v1/races/2026/TX/${SENATE}.json`))).toBe(false);
  });

  it('for a state office source, requires the date and writes nothing when the files are unchanged', async () => {
    const source = 'ky-sbe-2026';
    const kentucky = makeCopy([source]);
    const copyAll: Partial<RefreshDeps> = {
      fetchState: async (rawRoot, date) => {
        const latest = latestSnapshot(rawRoot, source);
        const src = JSON.parse(readFileSync(join(latest, 'SOURCE.json'), 'utf8')) as SourceJson;
        const files = src.files.map((f, i) => ({ name: f.path, url: src.urls[i]!, data: readFileSync(join(latest, f.path)) }));
        return writeSnapshot(rawRoot, { source_id: source, snapshot: date, upstream_commit: null, license: src.license, notes: 'copy' }, files);
      },
    };
    await expect(refresh(kentucky, { source }, copyAll)).rejects.toThrow(/--as-of/);
    const before = readdirSync(join(kentucky, 'data/raw', source));
    // Dates far ahead, so a later real refresh of this source cannot make them look old.
    expect(await refresh(kentucky, { source, date: '2099-01-02', asOf: '2099-01-01' }, copyAll)).toMatchObject({ changed: false });
    expect(readdirSync(join(kentucky, 'data/raw', source))).toEqual(before);
  });
});

describe('certifying Texas, following docs/REFRESH.md', () => {
  const dir = makeCopy([FEED]);
  beforeAll(() => publish(dir, isTexasFeed), 120_000);
  const build = () => buildAll(dir, isTexasFeed);
  const edit = (over: Partial<RaceMapRow>) => {
    const lines = read(dir, MAP).split('\n');
    const header = lines[0]!.split(',');
    const i = lines.findIndex((l) => l.includes(`,${SENATE},`));
    const f = (parse(lines[i]!) as string[][])[0]!;
    for (const [k, v] of Object.entries(over)) f[header.indexOf(k)] = v as string;
    lines[i] = f.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',');
    writeFileSync(join(dir, MAP), lines.join('\n'));
  };
  const baseRefs = read(dir, REFS);
  /** Hand-entered official totals: here, the county sums of the current file plus `off` for every candidate. */
  const enterTotals = (off = 0, url = 'https://example.gov/canvass-report.pdf') => {
    const race = JSON.parse(read(dir, `public/data/v1/races/2026/TX/${SENATE}.json`)) as RaceFile;
    const lines = race.candidates.map((c, i) => {
      const votes = race.votes[i]!.reduce<number>((s, v) => s + v!, 0) + off;
      return [SENATE, `"${c.name.toUpperCase().replace(/"/g, '""')}"`, votes, '', 'certified', url, '2026-12-09', 'Test total'].join(',');
    });
    writeFileSync(join(dir, REFS), baseRefs + lines.join('\n') + '\n');
  };
  const certification = { status: 'certified', certified_source: 'https://example.gov/canvass-report.pdf', certified_date: '2026-12-08' };
  const finalWording = { source_label: 'Texas Secretary of State results (canvassed)', method_note: '' };

  it('changing only the status fails', async () => {
    edit({ status: 'certified' });
    await expect(build()).rejects.toThrow(/2026-TX-us-senate-gen: Tier 2 .* no rows in statewide_totals\.csv/);
  });

  it('a recorded source and date without a Tier 2 total fails', async () => {
    edit({ ...certification, ...finalWording });
    await expect(build()).rejects.toThrow(/Tier 2/);
  });

  it('a Tier 2 total without a recorded source and date fails', async () => {
    edit({ certified_source: '', certified_date: '' });
    enterTotals();
    await expect(build()).rejects.toThrow(/cannot be certified[\s\S]*no certified_source/);
  });

  it('certifying counties taken before the canvass fails', async () => {
    edit(certification);
    await expect(build()).rejects.toThrow(/refresh the data first/);
  });

  it('after a refresh, a total outside the tolerance fails', async () => {
    // Back to unofficial, then step 2 of the document: refresh.
    edit({ status: 'unofficial', certified_source: '', certified_date: '' });
    writeFileSync(join(dir, REFS), baseRefs);
    const result = await refresh(dir, { source: FEED, state: 'TX', date: '2026-12-10', asOf: '2026-12-09' }, deps(bump(feedText(dir), 100, collinAndState)));
    expect(result.changed).toBe(true);
    edit(certification);
    enterTotals(10_000);
    await expect(build()).rejects.toThrow(/Tier 2 2026-TX-us-senate-gen FAILED/);
  });

  it('a total taken from the community feed fails', async () => {
    enterTotals(0, 'https://raw.githubusercontent.com/pushbuild/us-2026-election-results/main/data/tx.csv');
    await expect(build()).rejects.toThrow(/community feed/);
  });

  it('wording that still says "election night" fails', async () => {
    enterTotals();
    edit({ source_label: 'Texas Secretary of State election night feed via pushbuild/us-2026-election-results' });
    await expect(build()).rejects.toThrow(/still says the result is not final/);
  });

  it('with the evidence complete, the race is certified with passing Tier 2, and the others stay unofficial', async () => {
    edit(finalWording);
    const manifest = JSON.parse((await build()).get('public/data/v1/manifest.json')!) as { races: { race_id: string; status: string; validation: { tier2: string } }[] };
    expect(manifest.races.find((r) => r.race_id === SENATE)).toMatchObject({ status: 'certified', validation: { tier2: 'pass' } });
    expect(manifest.races.filter((r) => r.status === 'certified').map((r) => r.race_id)).toEqual([SENATE]);
  });
});

describe('certification of other sources', () => {
  const dir = makeCopy(['medsl-countypres']);
  // Maine as it stood: marked certified, nothing recorded, failing Tier 2.
  const maine = read(dir, MAP).split('\n').find((l) => l.includes(',2024-ME-president-gen,'))!;
  writeFileSync(join(dir, MAP), read(dir, MAP).replace(maine, maine.replace(/,(certified|unofficial),/, ',certified,').replace(/,[^,]*,[^,]*$/, ',,')));
  const only = (id: string) => buildAll(dir, (m) => m.race_id === id);

  it('a MEDSL race that fails Tier 2 without a recorded certification is held back, as before', async () => {
    const manifest = JSON.parse((await only('2024-ME-president-gen')).get('public/data/v1/manifest.json')!) as { races: unknown[]; coverage: { state: string }[] };
    expect(manifest.races).toEqual([]);
    expect(manifest.coverage[0]!.state).toBe('partial');
  });

  it('recording a certification on a race that fails Tier 2 stops the build', async () => {
    const text = read(dir, MAP);
    const line = text.split('\n').find((l) => l.includes(',2024-ME-president-gen,'))!;
    // The row is marked certified and has no certification recorded yet.
    expect(line).toMatch(/,certified,.*,,$/);
    writeFileSync(join(dir, MAP), text.replace(line, line.replace(/,,$/, ',https://example.gov/me.pdf,2024-12-01')));
    await expect(only('2024-ME-president-gen')).rejects.toThrow(/Tier 2 2024-ME-president-gen FAILED/);
  });

  it('regenerating the precinct rows keeps a certification a person recorded', () => {
    const latest = snapshotPath(MEDSL_PRECINCT_SOURCE_ID);
    const file = join(dir, MAP);
    const text = readFileSync(join(root, MAP), 'utf8');
    const line = text.split('\n').find((l) => l.startsWith(`${MEDSL_PRECINCT_SOURCE_ID},`) && l.includes(',unofficial,'))!;
    const certified = line.replace(',unofficial,', ',certified,').replace(/,,$/, ',https://example.gov/x.pdf,2024-12-01');
    expect(certified).not.toBe(line);
    writeFileSync(file, text.replace(line, certified));
    writePrecinctRaceMap(file, latest);
    const after = readFileSync(file, 'utf8').split('\n');
    expect(after).toContain(certified);
    expect([...after].sort()).toEqual(text.replace(line, certified).split('\n').sort());
  });
});

describe('pinned Texas fixtures', () => {
  it('cover the 27 Texas races, and each manifest entry agrees with the race built from the pinned snapshot', () => {
    expect(pinnedRows).toHaveLength(27);
    for (const row of pinnedRows) {
      const race = pinnedRace(row.race_id);
      const meta = pinnedMeta(row);
      expect(race.units, row.race_id).toHaveLength(meta.unit_count);
      expect(race.candidates.some((c) => c.group === 'D'), row.race_id).toBe(meta.has_dem);
      expect(race.candidates.some((c) => c.group === 'R'), row.race_id).toBe(meta.has_rep);
    }
  });
});

describe('docs/REFRESH.md', () => {
  const doc = readFileSync('docs/REFRESH.md', 'utf8').replace(/\r\n/g, '\n');

  it('gives the command, the files to edit and the exact column names', () => {
    expect(doc).toContain('npm run data:refresh -- --source pushbuild-2026 --state TX');
    expect(doc).toContain(REFERENCE_COLUMNS.join(','));
    for (const word of ['data/overrides/race_map.csv', 'data/reference/statewide_totals.csv', 'certified_source', 'certified_date', 'source_label', 'method_note', 'candidate_match', 'npm run data:build', 'npm test', 'docs/CHANGELOG-DATA.md']) {
      expect(doc, word).toContain(word);
    }
  });

  it('shows example reference rows that have the right number of columns', () => {
    const examples = doc.split('\n').filter((l) => l.startsWith('2026-TX-') && l.includes(',certified,'));
    expect(examples.length).toBeGreaterThan(1);
    for (const l of examples) expect((parse(l) as string[][])[0], l).toHaveLength(REFERENCE_COLUMNS.length);
  });
});
