// Refresh one source from its publisher: add a new raw snapshot, rebuild, and report every vote that changed.
// See docs/REFRESH.md. Nothing in data/raw is ever edited; if the rebuild fails, the new snapshot is removed again.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { buildAll, writeAll } from './build.ts';
import { isIsoDate } from './certify.ts';
import { PUSHBUILD_REPO, PUSHBUILD_SOURCE_ID } from './fetch/pushbuild.ts';
import { fetchState, STATE_SOURCES } from './fetch/states-2026.ts';
import { sha256, type SourceJson } from './lib/hash.ts';
import { download, latestSnapshot, writeSnapshot, type FetchedFile } from './lib/snapshot.ts';
import type { RaceFile, RaceMapRow } from './types.ts';

const MAP = 'data/overrides/race_map.csv';
const MANIFEST = 'public/data/v1/manifest.json';
export const CHANGELOG = 'docs/CHANGELOG-DATA.md';
/** Counties listed per race in the report, largest change first. */
const TOP_UNITS = 5;

// ---------------------------------------------------------------------------------------------------- the report

export interface ChangeRow {
  name: string;
  /** null: not in that version. */
  before: number | null;
  after: number | null;
}

export interface RaceDiff {
  race_id: string;
  /** `removed`: the race was on the map and is not any more. */
  kind: 'changed' | 'unchanged' | 'added' | 'removed';
  /** One row per candidate, then write-ins and other, then total votes. */
  rows: ChangeRow[];
  /** Units with any changed value, largest change first; each change is "name before to after". */
  units: { unit_id: string; changes: string[]; size: number }[];
}

const sum = (col: (number | null)[] | undefined): number | null =>
  col === undefined ? null : col.reduce<number>((s, v) => s + (v ?? 0), 0);

/** Statewide and per-unit differences between two versions of a race file. */
export function raceDiff(race_id: string, before: RaceFile | null, after: RaceFile | null): RaceDiff {
  const people = new Map<string, string>();
  for (const f of [after, before]) for (const c of f?.candidates ?? []) if (!people.has(c.candidate_id)) people.set(c.candidate_id, c.name);

  type Column = { name: string; of: (f: RaceFile) => (number | null)[] | undefined };
  const columns: Column[] = [
    ...[...people].map(([id, name]) => ({ name, of: (f: RaceFile) => f.votes[f.candidates.findIndex((c) => c.candidate_id === id)] })),
    { name: 'Write-ins and other', of: (f) => f.other_votes },
    { name: 'Total votes', of: (f) => f.total_votes },
  ];
  const rows = columns.map((c) => ({
    name: c.name,
    before: before === null ? null : sum(c.of(before)),
    after: after === null ? null : sum(c.of(after)),
  }));

  const units: RaceDiff['units'] = [];
  if (before !== null && after !== null) {
    const at = (f: RaceFile, c: Column, unit: string) => {
      const i = f.units.indexOf(unit);
      return i < 0 ? undefined : c.of(f)?.[i];
    };
    const show = (v: number | null | undefined) => (v === undefined ? 'absent' : v === null ? 'missing' : fmt(v));
    for (const unit_id of [...new Set([...before.units, ...after.units])].sort()) {
      const changes: string[] = [];
      let size = 0;
      for (const c of columns) {
        const x = at(before, c, unit_id);
        const y = at(after, c, unit_id);
        // A candidate who appears or disappears with no votes in this unit changed nothing here.
        if (x === y || (x === undefined && y === 0) || (x === 0 && y === undefined)) continue;
        changes.push(`${c.name} ${show(x)} to ${show(y)}`);
        size = Math.max(size, Math.abs((y ?? 0) - (x ?? 0)));
      }
      if (changes.length > 0) units.push({ unit_id, changes, size });
    }
    units.sort((a, b) => b.size - a.size || (a.unit_id < b.unit_id ? -1 : 1));
  }

  const same = before !== null && after !== null && units.length === 0 && rows.every((r) => r.before === r.after);
  const kind = before === null ? 'added' : after === null ? 'removed' : same ? 'unchanged' : 'changed';
  return { race_id, kind, rows, units };
}

const fmt = (n: number) => n.toLocaleString('en-US');
const cell = (n: number | null) => (n === null ? 'none' : fmt(n));
const delta = (r: ChangeRow) => {
  if (r.before === null || r.after === null) return 'n/a';
  const d = r.after - r.before;
  return d === 0 ? '0' : `${d > 0 ? '+' : '-'}${fmt(Math.abs(d))}`;
};

export interface ReportHeader {
  source_id: string;
  state: string;
  date: string;
  snapshot: string;
  previousSnapshot: string;
  commit: string | null;
  previousCommit: string | null;
  asOf: string;
  previousAsOf: string[];
}

/** The changed-data report, as one entry of docs/CHANGELOG-DATA.md. Deterministic for the same input. */
export function reportMarkdown(h: ReportHeader, diffs: RaceDiff[], reasons: Map<string, string>, unitNames: Map<string, string>, otherChanged: string[] = []): string {
  const of = (k: RaceDiff['kind']) => diffs.filter((d) => d.kind === k);
  const out = [
    `## ${h.date}: ${h.source_id} ${h.state}`,
    '',
    `- New snapshot: \`data/raw/${h.source_id}/${h.snapshot}\` (previous: \`${h.previousSnapshot}\`)`,
  ];
  if (h.commit !== null) out.push(`- Upstream commit: \`${h.commit}\` (previous: \`${h.previousCommit ?? 'unknown'}\`)`);
  out.push(
    `- Results as of ${h.asOf} (previous: ${h.previousAsOf.join(', ')})`,
    `- Races: ${diffs.length} checked, ${of('changed').length} changed, ${of('unchanged').length} unchanged, ${of('added').length} added, ${of('removed').length} removed`,
  );
  for (const d of of('removed')) out.push('', `**NO LONGER ON THE MAP: ${d.race_id}.** ${reasons.get(d.race_id) ?? 'The build gave no reason.'}`);
  if (otherChanged.length > 0) out.push('', `**Unexpected: races outside this refresh changed too:** ${otherChanged.join(', ')}`);
  for (const d of diffs.filter((x) => x.kind !== 'unchanged')) {
    out.push('', `### ${d.race_id} (${d.kind})`, '', '| Line | Before | After | Change |', '|---|---:|---:|---:|');
    for (const r of d.rows) out.push(`| ${r.name.replace(/\|/g, '/')} | ${cell(r.before)} | ${cell(r.after)} | ${delta(r)} |`);
    if (d.units.length > 0) {
      out.push('', `${d.units.length} ${d.units.length === 1 ? 'unit has' : 'units have'} changed values. Largest:`, '');
      for (const u of d.units.slice(0, TOP_UNITS)) out.push(`- ${unitNames.get(u.unit_id) ?? u.unit_id} (${u.unit_id}): ${u.changes.join('; ')}`);
      if (d.units.length > TOP_UNITS) out.push(`- and ${d.units.length - TOP_UNITS} more`);
    }
  }
  const quiet = of('unchanged').map((d) => d.race_id);
  if (quiet.length > 0) out.push('', `Unchanged: ${quiet.join(', ')}.`);
  return out.join('\n') + '\n';
}

/** Adds an entry above the older ones, keeping the file's introduction. */
export function addChangelogEntry(existing: string, entry: string): string {
  const text = existing.replace(/\r\n/g, '\n');
  const first = text.search(/^## /m);
  const intro = first < 0 ? text : text.slice(0, first);
  const older = first < 0 ? '' : text.slice(first);
  return `${intro.trimEnd()}\n\n${entry}${older === '' ? '' : `\n${older}`}`;
}

// ---------------------------------------------------------------------------------------------------- the refresh

export interface RefreshOptions {
  source: string;
  /** Required for the community feed, which has one file per state. */
  state?: string;
  /** Upstream commit of the community feed; default: its latest. */
  commit?: string;
  /** Name of the new snapshot (YYYY-MM-DD); default: today. */
  date?: string;
  /** "Results as of" date for the refreshed races; default for the feed: the newest time in the new file. */
  asOf?: string;
}

export interface RefreshDeps {
  download: (url: string) => Promise<Uint8Array>;
  latestCommit: () => Promise<string>;
  /** Writes a new snapshot of a state election office source and returns its directory. */
  fetchState: (rawRoot: string, date: string, sourceId: string) => Promise<string>;
  /** Rebuilds the generated files from the snapshots on disk. */
  build: (root: string) => Promise<Map<string, string>>;
}

const defaultDeps: RefreshDeps = {
  download,
  latestCommit: async () => {
    const url = `https://api.github.com/repos/${PUSHBUILD_REPO}/commits?per_page=1`;
    const list = JSON.parse(new TextDecoder().decode(await download(url))) as { sha: string }[];
    return list[0]!.sha;
  },
  fetchState,
  build: (root) => buildAll(root),
};

export type RefreshResult =
  | { changed: false; message: string }
  | { changed: true; snapshot: string; report: string; diffs: RaceDiff[] };

const readSource = (dir: string) => JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8')) as SourceJson;

/** The upstream commit of one file: it is part of the address the file was fetched from. */
const commitOf = (url: string) => /\/([0-9a-f]{40})\//.exec(url)?.[1] ?? null;

/** The day a feed file's newest row was updated or fetched, in US Eastern time (the feed's own convention). */
export function feedAsOf(csvText: string): string {
  const rows = parse(csvText, { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  let newest = 0;
  for (const r of rows) {
    const t = Date.parse(r.sourceUpdatedAt || r.fetchedAt || '');
    if (t > newest) newest = t;
  }
  if (newest === 0) throw new Error('The new file has no update or fetch times; give the date with --as-of YYYY-MM-DD.');
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(newest);
}

/** The first free snapshot name for a date: the date, then date plus b, c, ... It must sort after the latest one. */
export function snapshotName(base: string, date: string, previous: string): string {
  for (const suffix of ['', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    const name = date + suffix;
    if (name > previous && !existsSync(join(base, name))) return name;
  }
  throw new Error(`No free snapshot name for ${date} after ${previous}; the new snapshot must be dated on or after it.`);
}

/** race_map.csv with `as_of` replaced on the chosen rows. Every other character of the file is kept. */
export function setAsOf(text: string, raceIds: ReadonlySet<string>, asOf: string): string {
  const lines = text.split('\n');
  const header = lines[0]!.replace(/\r$/, '').split(',');
  const idCol = header.indexOf('race_id');
  const asOfCol = header.indexOf('as_of');
  const quote = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return lines
    .map((line, i) => {
      if (i === 0 || line.trim() === '') return line;
      const eol = line.endsWith('\r') ? '\r' : '';
      const fields = (parse(line.replace(/\r$/, ''), { relax_column_count: true }) as string[][])[0]!;
      if (!raceIds.has(fields[idCol]!) || fields[asOfCol] === asOf) return line;
      fields[asOfCol] = asOf;
      return fields.map(quote).join(',') + eol;
    })
    .join('\n');
}

export async function refresh(root: string, options: RefreshOptions, deps: Partial<RefreshDeps> = {}): Promise<RefreshResult> {
  const d = { ...defaultDeps, ...deps };
  const { source } = options;
  const isFeed = source === PUSHBUILD_SOURCE_ID;
  if (!isFeed && !(source in STATE_SOURCES)) {
    throw new Error(`No refresh for source "${source}". Supported: ${[PUSHBUILD_SOURCE_ID, ...Object.keys(STATE_SOURCES)].join(', ')}.`);
  }
  if (isFeed && options.state === undefined) throw new Error(`--state is required for ${source}`);
  for (const [flag, v] of [['--date', options.date], ['--as-of', options.asOf]] as const) {
    if (v !== undefined && !isIsoDate(v)) throw new Error(`${flag} "${v}" is not a date (YYYY-MM-DD)`);
  }
  if (!isFeed && options.asOf === undefined) throw new Error(`--as-of YYYY-MM-DD is required for ${source}: take it from the publisher's file or page`);

  const mapPath = join(root, MAP);
  const mapText = readFileSync(mapPath, 'utf8');
  const map = parse(mapText, { columns: true, skip_empty_lines: true }) as RaceMapRow[];
  const affected = map.filter((m) => m.source_id === source && (options.state === undefined || m.state_po === options.state));
  if (affected.length === 0) throw new Error(`race_map.csv has no race from ${source}${options.state ? ` for ${options.state}` : ''}`);
  const state = affected[0]!.state_po;
  const ids = new Set(affected.map((m) => m.race_id));

  const rawRoot = join(root, 'data/raw');
  const previous = latestSnapshot(rawRoot, source);
  const previousName = basename(previous);
  const previousSource = readSource(previous);
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const name = snapshotName(join(rawRoot, source), date, previousName);

  // 1. Fetch, and write the new snapshot.
  let snapshot: string;
  let commit: string | null = null;
  let previousCommit: string | null = null;
  let asOf = options.asOf;
  if (isFeed) {
    const file = `${state.toLowerCase()}.csv`;
    const index = previousSource.files.findIndex((f) => f.path === file);
    if (index < 0) throw new Error(`${previousName} has no ${file} to refresh`);
    commit = options.commit ?? (await d.latestCommit());
    previousCommit = commitOf(previousSource.urls[index]!);
    const url = `https://raw.githubusercontent.com/${PUSHBUILD_REPO}/${commit}/data/${file}`;
    const data = await d.download(url);
    if (sha256(data) === previousSource.files[index]!.sha256) {
      return { changed: false, message: `${file} at commit ${commit} is byte-identical to ${source}/${previousName}. Nothing was written.` };
    }
    asOf ??= feedAsOf(new TextDecoder().decode(data));
    // The build reads the latest snapshot, so the new one repeats every other file, unchanged, with its own address.
    const files: FetchedFile[] = previousSource.files.map((f, i) =>
      i === index ? { name: f.path, url, data } : { name: f.path, url: previousSource.urls[i]!, data: readFileSync(join(previous, f.path)) },
    );
    checkNotOlder(affected, asOf);
    snapshot = writeSnapshot(
      rawRoot,
      {
        source_id: source,
        snapshot: name,
        upstream_commit: commit,
        license: previousSource.license,
        notes: `Refresh of ${state}: ${file} is from upstream commit ${commit}. Every other file is copied unchanged from snapshot ${previousName}; each one's address names its own commit.`,
      },
      files,
    );
  } else {
    checkNotOlder(affected, asOf!);
    snapshot = await d.fetchState(rawRoot, name, source);
    const now = readSource(snapshot);
    const key = (s: SourceJson) => s.files.map((f) => `${f.path}:${f.sha256}`).sort().join();
    if (key(now) === key(previousSource)) {
      rmSync(snapshot, { recursive: true, force: true }); // written a moment ago by this run
      return { changed: false, message: `Every file of ${source} is byte-identical to snapshot ${previousName}. Nothing was written.` };
    }
  }

  // 2. Rebuild from it. On any failure, put everything back.
  const oldManifest = JSON.parse(readFileSync(join(root, MANIFEST), 'utf8')) as { races: { race_id: string; file: string }[] };
  let built: Map<string, string>;
  try {
    writeFileSync(mapPath, setAsOf(mapText, ids, asOf!));
    built = await d.build(root);
  } catch (e) {
    writeFileSync(mapPath, mapText);
    rmSync(snapshot, { recursive: true, force: true }); // written a moment ago by this run, never committed
    throw new Error(`The new data does not build, so nothing was changed.\n${(e as Error).message}`);
  }

  // 3. Compare with what was published, then write.
  const newManifest = JSON.parse(built.get(MANIFEST)!) as { races: { race_id: string; file: string }[]; coverage: { year: number; state_po: string; office: string; note: string }[] };
  const read = (rel: string) => JSON.parse(readFileSync(join(root, 'public/data/v1', rel), 'utf8')) as RaceFile;
  const oldFiles = new Map(oldManifest.races.map((r) => [r.race_id, r.file]));
  const newFiles = new Map(newManifest.races.map((r) => [r.race_id, r.file]));
  const diffs = [...ids]
    .sort()
    .filter((id) => oldFiles.has(id) || newFiles.has(id))
    .map((id) => {
      const before = oldFiles.has(id) ? read(oldFiles.get(id)!) : null;
      const after = newFiles.has(id) ? (JSON.parse(built.get(`public/data/v1/${newFiles.get(id)!}`)!) as RaceFile) : null;
      return raceDiff(id, before, after);
    });
  const otherChanged = [...newFiles]
    .filter(([id, file]) => !ids.has(id) && oldFiles.has(id) && built.get(`public/data/v1/${file}`) !== readFileSync(join(root, 'public/data/v1', file), 'utf8'))
    .map(([id]) => id);
  const reasons = new Map(
    diffs
      .filter((x) => x.kind === 'removed')
      .map((x) => [x.race_id, newManifest.coverage.find((c) => `${c.year}-${c.state_po}-${c.office}-gen` === x.race_id)?.note ?? '']),
  );
  const units = parse(readFileSync(join(root, 'data/crosswalk/units.csv'), 'utf8'), { columns: true }) as { unit_id: string; name: string }[];
  const report = reportMarkdown(
    { source_id: source, state, date, snapshot: name, previousSnapshot: previousName, commit, previousCommit, asOf: asOf!, previousAsOf: [...new Set(affected.map((m) => m.as_of))].sort() },
    diffs,
    reasons,
    new Map(units.map((u) => [u.unit_id, u.name])),
    otherChanged,
  );

  // A race that left the map must not leave its old file behind (the build check rejects unknown files).
  for (const x of diffs) if (x.kind === 'removed') rmSync(join(root, 'public/data/v1', oldFiles.get(x.race_id)!), { force: true });
  writeAll(root, built);
  const changelog = join(root, CHANGELOG);
  mkdirSync(dirname(changelog), { recursive: true });
  writeFileSync(changelog, addChangelogEntry(existsSync(changelog) ? readFileSync(changelog, 'utf8') : '# Data changelog\n', report));
  return { changed: true, snapshot, report, diffs };
}

/** A refresh may not move results back in time. */
function checkNotOlder(affected: RaceMapRow[], asOf: string): void {
  const newest = affected.map((m) => m.as_of).sort().pop()!;
  if (asOf < newest) throw new Error(`The new results are as of ${asOf}, older than the current ${newest}. Nothing was changed.`);
}

/** `--source x --state TX` and so on, as given after `refresh` on the command line. */
export function parseRefreshArgs(args: string[]): RefreshOptions {
  const names: Record<string, keyof RefreshOptions> = { '--source': 'source', '--state': 'state', '--commit': 'commit', '--date': 'date', '--as-of': 'asOf' };
  const out: Partial<RefreshOptions> = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = names[args[i]!];
    const value = args[i + 1];
    if (key === undefined || value === undefined || value.startsWith('--')) {
      throw new Error(`usage: npm run data:refresh -- --source <source_id> [--state XX] [--commit sha] [--date YYYY-MM-DD] [--as-of YYYY-MM-DD]\nNot understood: ${args.slice(i).join(' ')}`);
    }
    out[key] = value;
  }
  if (out.source === undefined) throw new Error('--source is required, for example --source pushbuild-2026 --state TX');
  return out as RefreshOptions;
}
