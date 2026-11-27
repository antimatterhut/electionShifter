import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { parse } from 'csv-parse/sync';
import { coverageMarkdown, sortCoverage, type CoverageRace, type CoverageRow } from './coverage.ts';
import { loadCrosswalk } from './crosswalk.ts';
import { MEDSL_PINNED_SHA, MEDSL_SOURCE_ID, MEDSL_REPO } from './fetch/medsl.ts';
import { buildGeo, GEO_VERSION } from './geo.ts';
import { sha256, verifySnapshot } from './lib/hash.ts';
import { latestSnapshot } from './lib/snapshot.ts';
import { buildRace } from './normalize.ts';
import { medslReference, REFERENCE_COLUMNS } from './sources/medsl.ts';
import { pushbuildAdapter } from './sources/pushbuild.ts';
import { tlcAdapter } from './sources/tlc.ts';
import { STATEWIDE_UNIT, type AdapterResult, type RaceFile, type RaceMapRow, type ReferenceRow } from './types.ts';
import { assertComplete, tier1, tier2 } from './validate.ts';

const V1 = 'public/data/v1';

function readCsv<T>(path: string): T[] {
  return parse(readFileSync(path, 'utf8'), { columns: true, skip_empty_lines: true }) as T[];
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Latest snapshot for a source, with its hashes re-verified. */
function snapshotFor(root: string, sourceId: string): string {
  const dir = latestSnapshot(join(root, 'data/raw'), sourceId);
  const problems = verifySnapshot(dir);
  if (problems.length > 0) throw new Error(`Raw integrity failed:\n${problems.join('\n')}`);
  return dir;
}

export function referencePath(root: string): string {
  return join(root, 'data/reference/statewide_totals.csv');
}

/** MEDSL state files that serve as the independent Tier 2 reference, by race. */
const MEDSL_REFERENCE_RACES = [
  { race_id: '2024-TX-president-gen', file: '2024-president-state.csv', office: 'US PRESIDENT' },
  { race_id: '2024-TX-us-senate-gen', file: '2024-senate-state.csv', office: 'US SENATE' },
];

/** Regenerate the Tier 2 reference file for 2024 President and Senate from the pinned MEDSL snapshot. */
export function writeReference(root: string): string {
  const map = readCsv<RaceMapRow>(join(root, 'data/overrides/race_map.csv'));
  const dir = snapshotFor(root, MEDSL_SOURCE_ID);
  const snapshot = dir.split(/[\\/]/).pop()!;
  const lines = [REFERENCE_COLUMNS.join(',')];
  for (const q of MEDSL_REFERENCE_RACES) {
    const m = map.find((x) => x.race_id === q.race_id);
    if (m === undefined) throw new Error(`${q.race_id} missing from race_map.csv`);
    const rows = medslReference(readFileSync(join(dir, q.file), 'utf8'), {
      race_id: m.race_id,
      state_po: m.state_po,
      office: q.office,
      source_url: `https://github.com/${MEDSL_REPO}/blob/${MEDSL_PINNED_SHA}/${q.file}`,
      retrieved: snapshot,
      commit: MEDSL_PINNED_SHA,
    });
    for (const r of rows) lines.push(REFERENCE_COLUMNS.map((c) => csvCell(r[c])).join(','));
  }
  const out = referencePath(root);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, lines.join('\n') + '\n');
  return out;
}

const stable = (n: number) => Number(n.toFixed(4));

/** Rebuild every generated file in memory. Keys are repo-relative paths with forward slashes. */
export async function buildAll(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const geo = await buildGeo(join(root, 'data/raw'));
  out.set('data/crosswalk/units.csv', geo.unitsCsv);
  out.set(`${V1}/units.json`, geo.unitsJson);
  for (const [st, text] of Object.entries(geo.topos)) out.set(`${V1}/geo/states/${st}.topo.json`, text);

  const xw = loadCrosswalk(root, geo.unitsCsv);
  const mapPath = join(root, 'data/overrides/race_map.csv');
  const map = readCsv<RaceMapRow>(mapPath);
  const refs = readCsv<ReferenceRow>(referencePath(root));

  const hashInputs: string[] = [
    `units.csv:${sha256(geo.unitsCsv)}`,
    `race_map.csv:${sha256(readFileSync(mapPath))}`,
    `statewide_totals.csv:${sha256(readFileSync(referencePath(root)))}`,
    `aliases.csv:${sha256(readFileSync(join(root, 'data/crosswalk/aliases.csv')))}`,
    `coverage_notes.csv:${sha256(readFileSync(join(root, 'data/overrides/coverage_notes.csv')))}`,
    `excluded_rows.csv:${sha256(readFileSync(join(root, 'data/overrides/excluded_rows.csv')))}`,
    `census:${sha256(readFileSync(join(snapshotFor(root, 'census-cb'), 'SOURCE.json')))}`,
  ];
  const seenSnapshots = new Set<string>();

  const metas: Record<string, unknown>[] = [];
  const coverage: CoverageRow[] = [];
  for (const m of [...map].sort((a, b) => (a.race_id < b.race_id ? -1 : 1))) {
    const dir = snapshotFor(root, m.source_id);
    if (!seenSnapshots.has(dir)) {
      seenSnapshots.add(dir);
      hashInputs.push(`${m.source_id}:${sha256(readFileSync(join(dir, 'SOURCE.json')))}`);
    }
    const text = readFileSync(join(dir, m.source_file), 'utf8');
    let res: AdapterResult;
    if (m.source_id.startsWith('pushbuild')) res = pushbuildAdapter(text, [m], xw);
    else if (m.source_id.startsWith('tlc')) res = tlcAdapter(text, m, xw);
    else throw new Error(`No adapter for source ${m.source_id}`);

    const units = xw.stateUnits(m.state_po);
    const race: RaceFile = buildRace(m.race_id, units, res.rows);

    // An unofficial feed race whose county rows do not reproduce the feed's own statewide row (or
    // that lacks a county) is "partial": recorded in the coverage matrix, never emitted.
    // Everything else, including every other source, still fails the build.
    let t1: 'pass' | 'na' = 'na';
    let t2: 'pass' | 'pending' = 'pending';
    let maxDiff = 0;
    try {
      assertComplete(race);
      if (res.statewide.length > 0) {
        maxDiff = Math.max(maxDiff, tier1(race, buildRace(m.race_id, [STATEWIDE_UNIT], res.statewide)));
        t1 = 'pass';
      }
    } catch (e) {
      if (!(m.source_id.startsWith('pushbuild') && m.status === 'unofficial')) throw e;
      coverage.push({
        year: Number(m.year),
        state_po: m.state_po,
        office: m.race_id.slice(`${m.year}-${m.state_po}-`.length, -'-gen'.length),
        state: 'partial',
        note: `Not emitted: ${String((e as Error).message).split('\n').slice(0, 3).join(' ').replace(/\s+/g, ' ').trim()}`,
      });
      continue;
    }
    if (m.status === 'certified') {
      maxDiff = Math.max(maxDiff, tier2(race, refs));
      t2 = 'pass';
    }

    const file = `races/${m.year}/${m.state_po}/${m.race_id}.json`;
    out.set(`${V1}/${file}`, JSON.stringify(race) + '\n');
    metas.push({
      race_id: m.race_id,
      year: Number(m.year),
      election_date: m.election_date,
      state_po: m.state_po,
      office: m.office,
      office_label: m.office_label,
      seat: m.seat === '' ? null : m.seat,
      stage: m.stage,
      status: m.status,
      as_of: m.as_of,
      source_ids: [m.source_id],
      source_label: m.source_label,
      file,
      unit_count: units.length,
      has_dem: race.candidates.some((c) => c.group === 'D'),
      has_rep: race.candidates.some((c) => c.group === 'R'),
      method_note: m.method_note === '' ? null : m.method_note,
      validation: { tier1: t1, tier2: t2, max_diff_pct: stable(maxDiff) },
    });
    coverage.push({
      year: Number(m.year),
      state_po: m.state_po,
      office: m.race_id.slice(`${m.year}-${m.state_po}-`.length, -'-gen'.length),
      state: 'ok',
      note: '',
    });
  }
  const manifest = {
    schema_version: 1,
    geo_version: GEO_VERSION,
    build_hash: sha256([...hashInputs].sort().join('\n')),
    races: metas,
    coverage: sortCoverage([...coverage, ...readCsv<Record<string, string>>(join(root, 'data/overrides/coverage_notes.csv')).map((r) => ({ year: Number(r.year), state_po: r.state_po!, office: r.office!, state: r.state as CoverageRow['state'], note: r.note! }))]),
  };
  out.set(`${V1}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
  const unitCounts = new Map<string, number>();
  for (const u of xw.units) unitCounts.set(u.state_po, (unitCounts.get(u.state_po) ?? 0) + 1);
  out.set('docs/coverage-2026.md', coverageMarkdown(2026, manifest.coverage, metas as unknown as CoverageRace[], unitCounts));
  return out;
}

export function writeAll(root: string, files: Map<string, string>): void {
  for (const [rel, text] of files) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split('\\').join('/'));
    }
  };
  walk(dir);
  return out;
}

/** Rebuild into a temp dir and byte-compare with the committed outputs. Returns problems. */
export async function verifyBuild(root: string): Promise<string[]> {
  const files = await buildAll(root);
  const tmp = mkdtempSync(join(tmpdir(), 'es-verify-'));
  const problems: string[] = [];
  try {
    writeAll(tmp, files);
    for (const rel of files.keys()) {
      let want: Buffer;
      try {
        want = readFileSync(join(root, rel));
      } catch {
        problems.push(`${rel}: missing from the repo; run npm run data:build`);
        continue;
      }
      if (!want.equals(readFileSync(join(tmp, rel)))) problems.push(`${rel}: differs from a fresh rebuild`);
    }
    const expected = new Set([...files.keys()].filter((k) => k.startsWith(`${V1}/`)).map((k) => k.slice(V1.length + 1)));
    for (const f of listFiles(join(root, V1))) {
      if (!expected.has(f)) problems.push(`${V1}/${f}: not produced by the pipeline (stale or hand-made)`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return problems;
}

