import { gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { parse } from 'csv-parse/sync';
import { alignmentNote, applyAlignment, type AlignmentRow } from './alignment.ts';
import { certificationProblems, claimsCertification, mapProblems } from './certify.ts';
import { crosscheckMarkdown, type CheckedRace } from './crosscheck.ts';
import { coverageMarkdown, unofficialMarkdown, officeOfRace, sortCoverage, statewideOfficesMarkdown, type CoverageRace, type CoverageRow } from './coverage.ts';
import { loadCrosswalk } from './crosswalk.ts';
import { MEDSL_COUNTYPRES_SOURCE_ID, MEDSL_PINNED_SHA, MEDSL_SOURCE_ID, MEDSL_REPO, TONMCG_FILE, TONMCG_SOURCE_ID } from './fetch/medsl.ts';
import { MEDSL_PRECINCT_SOURCE_ID } from './fetch/medsl-precinct.ts';
import { MEDSL_TOWN_SOURCE_ID } from './fetch/medsl-town.ts';
import { CENSUS_CT_SOURCE_ID } from './fetch/census.ts';
import { buildGeo, GEO_VERSION } from './geo.ts';
import { sha256, verifySnapshot, type SourceJson } from './lib/hash.ts';
import { latestSnapshot } from './lib/snapshot.ts';
import { buildRace } from './normalize.ts';
import { medslReference, REFERENCE_COLUMNS } from './sources/medsl.ts';
import { medslCountyAdapter } from './sources/medsl-county.ts';
import { medslPrecinctAdapter, STATEWIDE_OFFICES } from './sources/medsl-precinct.ts';
import { medslTownAdapter } from './sources/medsl-town.ts';
import { medslSenateAdapter } from './sources/medsl-senate.ts';
import { akDoeAdapter, akSummaryRows } from './sources/ak-doe.ts';
import { CENSUS_SLDL_SOURCE_ID } from './fetch/alaska.ts';
import { pushbuildAdapter } from './sources/pushbuild.ts';
import { alAdapter } from './sources/al-sos.ts';
import { caAdapter } from './sources/ca-sos.ts';
import { deAdapter } from './sources/de-doe.ts';
import { resultsExportAdapter } from './sources/results-export.ts';
import type { ReadFile } from './sources/state-common.ts';
import { vtAdapter } from './sources/vt-sos.ts';
import { dcAdapter } from './sources/dc-boe.ts';
import { hiAdapter } from './sources/hi-oe.ts';
import { kyAdapter } from './sources/ky-sbe.ts';
import { maAdapter } from './sources/ma-sos.ts';
import { mtAdapter, orAdapter } from './sources/mt-or-export.ts';
import { ncAdapter } from './sources/nc-sbe.ts';
import { ndAdapter } from './sources/nd-sos.ts';
import { nhAdapter } from './sources/nh-sos.ts';
import { wvAdapter } from './sources/wv-sos.ts';
import { wyAdapter } from './sources/wy-sos.ts';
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

/** MEDSL state files that serve as the independent Tier 2 reference, by office. */
const MEDSL_REFERENCE_FILES: Record<string, { file: string; office: string }> = {
  president: { file: '2024-president-state.csv', office: 'US PRESIDENT' },
  'us-senate': { file: '2024-senate-state.csv', office: 'US SENATE' },
};

/**
 * Regenerate the MEDSL rows of the Tier 2 reference file, for every 2024 President and Senate race in
 * race_map.csv, from the pinned MEDSL state files. A race the state file does not cover (Nebraska's special
 * election) gets no rows, so it cannot be marked certified. Hand-entered rows are kept: those of any other race,
 * and those of a covered race that has a total from somewhere else (it then replaces MEDSL's).
 */
export function writeReference(root: string): string {
  const map = readCsv<RaceMapRow>(join(root, 'data/overrides/race_map.csv'));
  const dir = snapshotFor(root, MEDSL_SOURCE_ID);
  const snapshot = dir.split(/[\\/]/).pop()!;
  const out = referencePath(root);
  const existing = existsSync(out) ? readCsv<ReferenceRow>(out) : [];
  const fromMedsl = (r: ReferenceRow) => r.source_url.startsWith(`https://github.com/${MEDSL_REPO}/`);
  const kept = existing.filter((r) => !fromMedsl(r));
  const replaced = new Set(kept.map((r) => r.race_id));
  const all: ReferenceRow[] = [...kept];
  const wanted = map.filter((m) => m.year === '2024' && MEDSL_REFERENCE_FILES[m.office] !== undefined && !replaced.has(m.race_id));
  for (const m of wanted) {
    const q = MEDSL_REFERENCE_FILES[m.office]!;
    const rows = medslReference(readFileSync(join(dir, q.file), 'utf8'), {
      race_id: m.race_id,
      state_po: m.state_po,
      office: q.office,
      special: m.seat === 'special',
      source_url: `https://github.com/${MEDSL_REPO}/blob/${MEDSL_PINNED_SHA}/${q.file}`,
      retrieved: snapshot,
      commit: MEDSL_PINNED_SHA,
    });
    all.push(...rows);
  }
  // Sorting is stable, so the rows of one race keep their order.
  all.sort((a, b) => (a.race_id < b.race_id ? -1 : a.race_id > b.race_id ? 1 : 0));
  const lines = [REFERENCE_COLUMNS.join(','), ...all.map((r) => REFERENCE_COLUMNS.map((c) => csvCell(r[c])).join(','))];
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, lines.join('\n') + '\n');
  return out;
}

/** State election office sources (Phases 16 and 17). Each adapter reads one or more files of its snapshot. */
const STATE_ADAPTERS: Record<string, (read: ReadFile, m: RaceMapRow, xw: ReturnType<typeof loadCrosswalk>) => AdapterResult> = {
  'al-sos-2026': alAdapter,
  'ca-sos-2026': caAdapter,
  'dc-boe-2026': dcAdapter,
  'de-doe-2026': deAdapter,
  'hi-oe-2026': hiAdapter,
  'ky-sbe-2026': kyAdapter,
  'ma-sos-2026': maAdapter,
  'mt-sos-2026': mtAdapter,
  'nc-sbe-2026': ncAdapter,
  'nd-sos-2026': ndAdapter,
  'ne-sos-2026': resultsExportAdapter,
  'nh-sos-2026': nhAdapter,
  'nm-sos-2026': resultsExportAdapter,
  'or-sos-2026': orAdapter,
  'sd-sos-2026': resultsExportAdapter,
  'vt-sos-2026': vtAdapter,
  'wv-sos-2026': wvAdapter,
  'wy-sos-2026': wyAdapter,
};

const stable = (n: number) => Number(n.toFixed(4));

/** The address the county values of a race were read from, according to its snapshot's SOURCE.json. */
function sourceFileUrl(dir: string, file: string): string | null {
  const src = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8')) as SourceJson;
  return src.urls[src.files.findIndex((f) => f.path === file)] ?? null;
}

/**
 * Rebuild every generated file in memory. Keys are repo-relative paths with forward slashes.
 *
 * With `only`, builds just those races and a manifest listing them, using the committed unit registry: no geometry
 * and no reports. That is for checking a few races quickly; it is never what gets published.
 */
export async function buildAll(root: string, only?: (m: RaceMapRow) => boolean): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const geo = only === undefined ? await buildGeo(join(root, 'data/raw')) : null;
  const unitsCsv = geo?.unitsCsv ?? readFileSync(join(root, 'data/crosswalk/units.csv'), 'utf8');
  const ctTownCsv = geo?.ctTownCsv ?? readFileSync(join(root, 'data/crosswalk/ct_town_to_region.csv'), 'utf8');
  if (geo !== null) {
    out.set('data/crosswalk/units.csv', geo.unitsCsv);
    out.set(`${V1}/units.json`, geo.unitsJson);
    for (const [st, text] of Object.entries(geo.topos)) out.set(`${V1}/geo/states/${st}.topo.json`, text);
    out.set(`${V1}/geo/national.topo.json`, geo.national);
    out.set('data/crosswalk/ct_town_to_region.csv', geo.ctTownCsv);
  }
  const xw = loadCrosswalk(root, unitsCsv, ctTownCsv);
  const mapPath = join(root, 'data/overrides/race_map.csv');
  const wholeMap = readCsv<RaceMapRow>(mapPath);
  const problems = mapProblems(wholeMap);
  if (problems.length > 0) throw new Error(`race_map.csv FAILED:\n${problems.join('\n')}`);
  const map = only === undefined ? wholeMap : wholeMap.filter(only);
  const refs = readCsv<ReferenceRow>(referencePath(root));
  const alignPath = join(root, 'data/overrides/alignment.csv');
  const alignment = readCsv<AlignmentRow>(alignPath);
  const gapsPath = join(root, 'data/overrides/unit_gaps.csv');
  const unitGaps = readCsv<{ source_id: string; state_po: string; unit_id: string; reason: string }>(gapsPath);
  for (const g of unitGaps) if (!xw.unitIds.has(g.unit_id)) throw new Error(`unit_gaps.csv: unknown unit ${g.unit_id}`);

  const akSummary = readFileSync(join(root, 'data/reference/ak_summary_totals.csv'), 'utf8');
  const hashInputs: string[] = geo === null ? [] : [
    `ak_summary_totals.csv:${sha256(akSummary)}`,
    `census-sldl:${sha256(readFileSync(join(snapshotFor(root, CENSUS_SLDL_SOURCE_ID), 'SOURCE.json')))}`,
    `units.csv:${sha256(geo.unitsCsv)}`,
    `race_map.csv:${sha256(readFileSync(mapPath))}`,
    `statewide_totals.csv:${sha256(readFileSync(referencePath(root)))}`,
    `aliases.csv:${sha256(readFileSync(join(root, 'data/crosswalk/aliases.csv')))}`,
    `coverage_notes.csv:${sha256(readFileSync(join(root, 'data/overrides/coverage_notes.csv')))}`,
    `unit_gaps.csv:${sha256(readFileSync(gapsPath))}`,
    `alignment.csv:${sha256(readFileSync(alignPath))}`,
    `excluded_rows.csv:${sha256(readFileSync(join(root, 'data/overrides/excluded_rows.csv')))}`,
    `census:${sha256(readFileSync(join(snapshotFor(root, 'census-cb'), 'SOURCE.json')))}`,
    `census-ct:${sha256(readFileSync(join(snapshotFor(root, CENSUS_CT_SOURCE_ID), 'SOURCE.json')))}`,
  ];
  const seenSnapshots = new Set<string>();

  const precinctText = { path: '', text: '' }; // races are sorted by id, so one state's precinct file is read once
  const rawFiles = new Map<string, Buffer>(); // state office files are read once and shared by their races
  const checkedRaces: CheckedRace[] = [];
  const metas: Record<string, unknown>[] = [];
  const coverage: CoverageRow[] = [];
  for (const m of [...map].sort((a, b) => (a.race_id < b.race_id ? -1 : 1))) {
    const dir = snapshotFor(root, m.source_id);
    if (!seenSnapshots.has(dir)) {
      seenSnapshots.add(dir);
      hashInputs.push(`${m.source_id}:${sha256(readFileSync(join(dir, 'SOURCE.json')))}`);
    }
    const isPrecinct = m.source_id === MEDSL_PRECINCT_SOURCE_ID;
    const textPath = join(dir, m.source_file);
    const stateAdapter = STATE_ADAPTERS[m.source_id];
    const read: ReadFile = (name) => {
      const path = join(dir, name);
      let data = rawFiles.get(path);
      if (data === undefined) {
        data = readFileSync(path);
        rawFiles.set(path, data);
      }
      return data;
    };
    let text = '';
    if (stateAdapter !== undefined) {
      // The adapter reads its own (binary or multiple) files.
    } else if (isPrecinct) {
      if (precinctText.path !== textPath) {
        precinctText.path = textPath;
        precinctText.text = gunzipSync(readFileSync(textPath)).toString('utf8');
      }
      text = precinctText.text;
    } else if (m.source_file.endsWith('.gz')) text = gunzipSync(readFileSync(textPath)).toString('utf8');
    else text = readFileSync(textPath, 'utf8');
    let res: AdapterResult;
    if (stateAdapter !== undefined) res = stateAdapter(read, m, xw);
    else if (m.source_id.startsWith('pushbuild')) res = pushbuildAdapter(text, [m], xw);
    else if (m.source_id.startsWith('tlc')) res = tlcAdapter(text, m, xw);
    else if (m.source_id === MEDSL_COUNTYPRES_SOURCE_ID) res = medslCountyAdapter(text, m, xw);
    else if (m.source_id === MEDSL_SOURCE_ID) res = medslSenateAdapter(text, m, xw);
    else if (isPrecinct) res = medslPrecinctAdapter(text, m, xw);
    else if (m.source_id === MEDSL_TOWN_SOURCE_ID) res = medslTownAdapter(text, m, xw);
    else if (m.source_id.startsWith('ak-doe')) res = akDoeAdapter(text, m, xw, akSummaryRows(akSummary, m.race_id));
    else throw new Error(`No adapter for source ${m.source_id}`);

    // An unallocated unit (votes tied to no county) is part of a race only when the source reports votes there.
    // Rhode Island's federal precinct and Alaska's HD99 have ballots for federal offices only, so state offices have no such unit.
    const unallocated = new Set(xw.units.filter((u) => u.kind === 'unallocated').map((u) => u.unit_id));
    const reported = new Set(res.rows.map((r) => r.unit_id));
    const units = xw.stateUnits(m.state_po).filter((u) => !unallocated.has(u) || reported.has(u));
    const race: RaceFile = buildRace(m.race_id, units, res.rows);
    // A unit listed in unit_gaps.csv has no row of its own in this source (its votes are reported inside
    // another unit). It stays null in the emitted race; every other unit must be complete.
    const gaps = new Set(unitGaps.filter((g) => g.source_id === m.source_id && g.state_po === m.state_po).map((g) => g.unit_id));
    const checked: RaceFile = gaps.size === 0 ? race : buildRace(m.race_id, units.filter((u) => !gaps.has(u)), res.rows);
    for (const g of gaps) if (res.rows.some((r) => r.unit_id === g)) throw new Error(`${m.race_id}: unit ${g} is declared a gap but has rows`);
    const isMedsl = m.source_id === MEDSL_COUNTYPRES_SOURCE_ID || m.source_id === MEDSL_SOURCE_ID || m.source_id === MEDSL_TOWN_SOURCE_ID;

    // A race that fails validation because of rows that cannot be assigned to a unit is "partial":
    // recorded in the coverage matrix, never emitted. This applies to unofficial feed races (Tier 1) and
    // to MEDSL races (completeness or Tier 2). Every other source still fails the build.
    // Tier 2 as reported for every MEDSL race, whether or not the race is certified or emitted.
    let report: Pick<CheckedRace, 'tier2' | 'max_diff_pct' | 'note'> = { tier2: 'not checked', max_diff_pct: 0, note: '' };
    if (isMedsl) {
      try {
        assertComplete(checked);
        report = { tier2: 'pass', max_diff_pct: stable(tier2(checked, refs)), note: '' };
      } catch (e) {
        const msg = String((e as Error).message).split('\n').slice(0, 3).join(' ').replace(/\s+/g, ' ').trim();
        report = { tier2: msg.includes('FAILED') ? 'fail' : 'not checked', max_diff_pct: 0, note: msg };
      }
    }
    const record = (emitted: boolean) => {
      if (!isMedsl) return;
      checkedRaces.push({
        race_id: m.race_id,
        state_po: m.state_po,
        office: m.office,
        status: m.status,
        emitted,
        ...report,
        derived_zero: res.derived_zero?.length ?? 0,
        race,
      });
    };
    let t1: 'pass' | 'na' = 'na';
    let t2: 'pass' | 'pending' = 'pending';
    let maxDiff = 0;
    const mayBePartial = (m.source_id.startsWith('pushbuild') && m.status === 'unofficial') || isMedsl || isPrecinct;
    try {
      if (isPrecinct && (res.excluded?.length ?? 0) > 0) {
        throw new Error(`votes reported outside any county were left out (${res.excluded!.join(", ")}); county totals would be too low, and there is no independent total to check them against`);
      }
      assertComplete(checked);
      if (res.statewide.length > 0) {
        maxDiff = Math.max(maxDiff, tier1(checked, buildRace(m.race_id, [STATEWIDE_UNIT], res.statewide)));
        t1 = 'pass';
      }
      if (m.status === 'certified') {
        maxDiff = Math.max(maxDiff, tier2(checked, refs));
        t2 = 'pass';
      }
    } catch (e) {
      // A recorded certification that does not check out stops the build; it never just drops the race.
      if (!mayBePartial || claimsCertification(m)) throw new Error(`${m.race_id}: ${(e as Error).message}`);
      coverage.push({
        year: Number(m.year),
        state_po: m.state_po,
        office: m.race_id.slice(`${m.year}-${m.state_po}-`.length, -'-gen'.length),
        state: 'partial',
        note: `Not emitted: ${
          isPrecinct
            ? (res.excluded?.length ?? 0) > 0
              ? (e as Error).message
              : gapNote(checked, res)
            : String((e as Error).message).split('\n').slice(0, 3).join(' ').replace(/\s+/g, ' ').trim()
        }`,
      });
      record(false);
      continue;
    }
    record(true);
    if (m.status === 'certified') {
      const lacking = certificationProblems(m, refs, sourceFileUrl(dir, m.source_file));
      if (lacking.length > 0) throw new Error(`${m.race_id} cannot be certified:\n  ${lacking.join('\n  ')}`);
    }

    const file = `races/${m.year}/${m.state_po}/${m.race_id}.json`;
    // Validation above reads the source's own parties; alignment only says which side a candidate counts on in the app.
    const shown = applyAlignment(race, alignment);
    const side = (s: 'D' | 'R') => shown.candidates.some((c) => (c.aligned ?? c.group) === s);
    const note = [alignmentNote(race, alignment), m.method_note].filter(Boolean).join(' ');
    out.set(`${V1}/${file}`, JSON.stringify(shown) + '\n');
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
      has_dem: side('D'),
      has_rep: side('R'),
      method_note: note === '' ? null : note,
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
  if (geo === null) {
    out.set(`${V1}/manifest.json`, JSON.stringify({ schema_version: 1, geo_version: GEO_VERSION, races: metas, coverage: sortCoverage(coverage) }, null, 2) + '\n');
    return out;
  }
  const emitted = new Set(metas.map((x) => x.race_id));
  for (const a of alignment) if (!emitted.has(a.race_id)) throw new Error(`alignment.csv: ${a.race_id} is not a race on the map`);
  const manifest = {
    schema_version: 1,
    geo_version: GEO_VERSION,
    build_hash: sha256([...hashInputs].sort().join('\n')),
    races: metas,
    coverage: sortCoverage([...coverage, ...readCsv<Record<string, string>>(join(root, 'data/overrides/coverage_notes.csv')).map((r) => ({ year: Number(r.year), state_po: r.state_po!, office: r.office!, state: r.state as CoverageRow['state'], note: r.note! }))]),
  };
  out.set(`${V1}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
  const unitCounts = new Map<string, number>();
  for (const u of xw.units.filter((x) => x.kind !== 'unallocated')) unitCounts.set(u.state_po, (unitCounts.get(u.state_po) ?? 0) + 1);
  const tonDir = snapshotFor(root, TONMCG_SOURCE_ID);
  hashInputs.push(`${TONMCG_SOURCE_ID}:${sha256(readFileSync(join(tonDir, 'SOURCE.json')))}`);
  const txMedsl = medslTexas(root, xw, map);
  const tlcPres = metas.find((x) => x.race_id === '2024-TX-president-gen');
  if (tlcPres === undefined) throw new Error('2024-TX-president-gen missing; cannot compare Texas with MEDSL');
  const tlcRace = JSON.parse(out.get(`${V1}/${(tlcPres as { file: string }).file}`)!) as RaceFile;
  const geography = [
    ...coverage2024Notes(root),
    ...readCsv<{ source_id: string; state_po: string; source_label: string; reason: string }>(join(root, 'data/overrides/excluded_rows.csv'))
      .filter((r) => r.source_id.startsWith('medsl') && r.source_id !== MEDSL_PRECINCT_SOURCE_ID)
      .map((r) => `${r.source_id} ${r.state_po} "${r.source_label}": ${r.reason}`),
    ...unitGaps.filter((g) => g.source_id.startsWith('medsl')).map((g) => `${g.source_id} ${g.state_po} unit ${g.unit_id}: ${g.reason}`),
  ];
  out.set(
    'docs/crosscheck-2024.md',
    crosscheckMarkdown(checkedRaces, readFileSync(join(tonDir, TONMCG_FILE), 'utf8'), { medsl: txMedsl, tlc: tlcRace }, { geography }),
  );
  out.set('docs/coverage-2026.md', coverageMarkdown(2026, manifest.coverage, metas as unknown as CoverageRace[], unitCounts));
  out.set('docs/unofficial-races.md', unofficialMarkdown(metas as unknown as CoverageRace[]));
  const inScope = new Set(Object.values(STATEWIDE_OFFICES).map((s) => s.office));
  const slim = metas.map((x) => ({ race_id: x.race_id as string, year: x.year as number, state_po: x.state_po as string, office_label: x.office_label as string }));
  const gov2026 = new Set(slim.filter((r) => r.year === 2026 && officeOfRace(r.race_id, 2026, r.state_po) === 'governor').map((r) => r.state_po));
  out.set('docs/coverage-2024-statewide.md', statewideOfficesMarkdown(inScope, manifest.coverage, slim, gov2026));
  return out;
}

/**
 * Why a precinct-built race is incomplete: counties with a suppressed (`*`) or blank precinct value, and counties
 * where a candidate has no rows at all. Both stay null; nothing is estimated.
 */
function gapNote(race: RaceFile, res: AdapterResult): string {
  const suppressed = new Set(res.suppressed ?? []);
  const label = (s: string) => s.replace(/"/g, "'"); // the manifest must hold no backslashes, which a JSON-escaped quote would add
  const list = (xs: string[]) => `${xs.slice(0, 5).join(', ')}${xs.length > 5 ? ', ...' : ''}`;
  const bad = new Set<number>();
  const supCells: string[] = [];
  const missing: { name: string; units: string[] }[] = [];
  race.candidates.forEach((c, k) => {
    const sup: string[] = [];
    const none: string[] = [];
    race.votes[k]!.forEach((v, i) => {
      if (v !== null) return;
      bad.add(i);
      (suppressed.has(`${race.units[i]}|${c.name}`) ? sup : none).push(race.units[i]!);
    });
    if (sup.length > 0) supCells.push(...sup.map((u) => `${u}`));
    if (none.length > 0) missing.push({ name: c.name, units: none });
  });
  const parts: string[] = [];
  if (supCells.length > 0) parts.push(`${new Set(supCells).size} counties have a suppressed (*) or blank precinct value (${list([...new Set(supCells)])})`);
  missing.sort((x, y) => y.units.length - x.units.length);
  for (const m of missing.slice(0, 3)) parts.push(`${label(m.name)} has no rows in ${m.units.length} of ${race.units.length} counties (${list(m.units)})`);
  if (missing.length > 3) parts.push(`${missing.length - 3} more candidates with missing counties`);
  if (parts.length === 0) return 'vote values do not add up (a county total differs from its candidates plus other votes)';
  return `${bad.size} of ${race.units.length} counties are incomplete and stay null: ${parts.join('; ')}`;
}

/** 2024 coverage rows that say a state is waiting for a later phase. */
function coverage2024Notes(root: string): string[] {
  return readCsv<{ year: string; state_po: string; office: string; state: string; note: string }>(join(root, 'data/overrides/coverage_notes.csv'))
    .filter((r) => r.year === '2024')
    .map((r) => `${r.state_po} (${r.state}): ${r.note}`);
}

/** The MEDSL county file read for Texas only, to compare with the Texas Legislative Council race. */
function medslTexas(root: string, xw: ReturnType<typeof loadCrosswalk>, map: RaceMapRow[]): RaceFile {
  const any = map.find((m) => m.source_id === MEDSL_COUNTYPRES_SOURCE_ID);
  if (any === undefined) throw new Error('No MEDSL president row in race_map.csv');
  const dir = snapshotFor(root, MEDSL_COUNTYPRES_SOURCE_ID);
  const m: RaceMapRow = { ...any, state_po: 'TX', race_id: '2024-TX-president-gen' };
  const res = medslCountyAdapter(readFileSync(join(dir, any.source_file), 'utf8'), m, xw);
  return buildRace(m.race_id, xw.stateUnits('TX'), res.rows);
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

