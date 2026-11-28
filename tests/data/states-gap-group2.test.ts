import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { latestSnapshot } from '../../pipeline/lib/snapshot.ts';
import { readXlsx } from '../../pipeline/lib/xlsx.ts';
import { readZip } from '../../pipeline/lib/zip.ts';
import type { RaceFile, RaceMapRow } from '../../pipeline/types.ts';
import { assertComplete } from '../../pipeline/validate.ts';

// Phase 17: 2026 gap states, group 2. Every county value is recounted from the raw state files here, without the
// pipeline adapters (only the file-format readers are shared), and checked against a second official document
// wherever the state publishes one.

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const csv = <T>(text: string, extra: object = {}) => parse(text, { columns: true, skip_empty_lines: true, bom: true, ...extra }) as T[];

/** State -> [county units, races on the map]. */
const DONE: Record<string, [number, number]> = {
  DC: [1, 6], HI: [5, 1], KY: [120, 1], MA: [14, 6], MT: [56, 2], ND: [53, 9], NH: [10, 2], OR: [36, 2], WV: [55, 1], WY: [23, 6],
};
const PENDING = ['IL', 'ME', 'MS', 'NV', 'NY', 'TN'];
const SOURCE: Record<string, string> = {
  DC: 'dc-boe-2026', HI: 'hi-oe-2026', KY: 'ky-sbe-2026', MA: 'ma-sos-2026', MT: 'mt-sos-2026', ND: 'nd-sos-2026',
  NH: 'nh-sos-2026', OR: 'or-sos-2026', WV: 'wv-sos-2026', WY: 'wy-sos-2026',
};
/** The only hosts a Phase 17 file may come from. */
const OFFICIAL_HOSTS = [
  'electionresults.dcboe.org', // DC Board of Elections
  'elections.hawaii.gov',
  'vrsws.sos.ky.gov',
  'elect.ky.gov',
  'electionstats.state.ma.us',
  'electionresults.mt.gov',
  'api.resultsnd.sos.nd.gov',
  'www.sos.nh.gov',
  'results.oregonvotes.gov',
  'results.enr.clarityelections.com', // the reporting service sos.wv.gov links to
  'sos.wyo.gov',
];

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  office: string;
  office_label: string;
  status: string;
  file: string;
  unit_count: number;
  source_ids: string[];
  source_label: string;
  method_note: string | null;
  has_dem: boolean;
  has_rep: boolean;
  validation: { tier1: string; tier2: string; max_diff_pct: number };
}
const manifest = JSON.parse(read('public/data/v1/manifest.json')) as {
  races: Meta[];
  coverage: { year: number; state_po: string; office: string; state: string; note: string }[];
};
const units = csv<{ unit_id: string; state_po: string; name: string }>(read('data/crosswalk/units.csv'));
const map = csv<RaceMapRow>(read('data/overrides/race_map.csv'));
const races = manifest.races.filter((r) => r.year === 2026 && DONE[r.state_po] !== undefined);
const raceFile = (m: Meta) => JSON.parse(read(`public/data/v1/${m.file}`)) as RaceFile;
const meta = (id: string) => {
  const m = races.find((x) => x.race_id === id);
  if (m === undefined) throw new Error(`no race ${id}`);
  return m;
};

const squash = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const key = (s: string) => s.normalize('NFD').replace(/&/g, 'and').replace(/[^A-Za-z]/g, '').toUpperCase();
const num = (v: unknown) => {
  const n = Number(String(v).replace(/,/g, ''));
  if (String(v).trim() === '' || !Number.isInteger(n)) throw new Error(`not a number: ${String(v)}`);
  return n;
};
function unitByName(st: string, name: string): string {
  const hit = units.filter((u) => u.state_po === st && key(u.name) === key(name));
  if (hit.length !== 1) throw new Error(`${st}: ${hit.length} units named ${name}`);
  return hit[0]!.unit_id;
}

const rawDir = (source: string) => latestSnapshot(join(root, 'data/raw'), source);
const rawBytes = (source: string, file: string) => readFileSync(join(rawDir(source), file));
const rawText = (source: string, file: string) => rawBytes(source, file).toString('utf8').replace(/^﻿/, '');

/** The text strings drawn by a PDF, in drawing order. */
function pdfText(bytes: Buffer): string[] {
  const s = bytes.toString('latin1');
  const out: string[] = [];
  for (const m of s.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    let page: string;
    try {
      page = inflateSync(bytes.subarray(start, s.indexOf('endstream', start))).toString('latin1');
    } catch {
      continue; // not a compressed text stream (an image, for example)
    }
    for (const t of page.matchAll(/\((?:\\.|[^\\()])*\)\s*Tj|\[(?:[^\]]*)\]\s*TJ/g)) {
      const word = [...t[0].matchAll(/\(((?:\\.|[^\\()])*)\)/g)].map((x) => x[1]).join('');
      if (word !== '') out.push(word);
    }
  }
  return out;
}

/** candidate name -> unit id -> votes */
type Counts = Map<string, Map<string, number>>;
function add(c: Counts, name: string, unit: string, v: number): void {
  const m = c.get(name) ?? new Map<string, number>();
  m.set(unit, (m.get(unit) ?? 0) + v);
  c.set(name, m);
}
const WRITE_IN = /^(write-?ins?|all others)$/i;

const tsv = (text: string) => parse(text, { delimiter: '\t', relax_column_count: true, relax_quotes: true, skip_empty_lines: true }) as string[][];
const hiDetail = tsv(rawText('hi-oe-2026', 'media.txt')).slice(3);
/** Each Hawaii precinct's county, read from the county contests on its ballot. */
const hiCounty = new Map<string, string>();
for (const r of hiDetail) {
  const title = r[7]!;
  const county = /^1\. Hawai/.test(title) ? 'Hawaii' : /^Maui:/.test(title) ? 'Maui' : /^Charter Question/.test(title) ? 'Honolulu' : /^Relating to the Planning Commission/.test(title) ? 'Kauai' : undefined;
  if (county !== undefined) hiCounty.set(r[0]!, county);
}

const maCounties = ['Barnstable', 'Berkshire', 'Bristol', 'Dukes', 'Essex', 'Franklin', 'Hampden', 'Hampshire', 'Middlesex', 'Nantucket', 'Norfolk', 'Plymouth', 'Suffolk', 'Worcester'];
const maPage = (county: string) => rawText('ma-sos-2026', `county-${county}.html`);
const maTown = new Map<string, string>();
// Town links are the only labelled links that carry an href.
for (const c of maCounties) for (const x of maPage(c).matchAll(/<a class="label" href="javascript:void\(0\);"[^>]*>([^<]+)<\/a>/g)) maTown.set(squash(x[1]), c);
/** The sheet header row of a Montana or Oregon contest: its title, then "County". */
const isGridHeader = (contest: string) => (r: unknown[] | undefined) => r?.[0] === contest && r[1] === 'County';

const wySheet = readXlsx(readZip(rawBytes('wy-sos-2026', '2026_Wyoming_General_Results.zip')).find((e) => e.name.startsWith('2026 General Results Summaries'))!.data)
  .find((s) => s.name === 'Statewide Candidates')!.rows;

const sheetCache = new Map<string, ReturnType<typeof readXlsx>>();
const sheetsOf = (source: string, file: string) => {
  const k = `${source}/${file}`;
  if (!sheetCache.has(k)) sheetCache.set(k, readXlsx(rawBytes(source, file)));
  return sheetCache.get(k)!;
};

function recount(m: RaceMapRow): Counts {
  const out: Counts = new Map();
  const st = m.state_po;
  if (st === 'DC') {
    for (const r of csv<Record<string, string>>(rawText(m.source_id, m.source_file))) {
      if (r.ContestName !== m.source_contest || /^(OVER|UNDER) VOTES$/.test(r.Candidate!)) continue;
      add(out, squash(r.Candidate!.replace(new RegExp(`^${r.Party} `), '')), '11001', num(r.Votes));
    }
  } else if (st === 'HI') {
    for (const r of hiDetail) {
      if (r[7] !== m.source_contest || /^OS /.test(r[0]!)) continue;
      const lines = r[10]!.split(/\r?\n/);
      const name = `${lines[0]!.replace(/^\([A-Z]\) /, '')} / ${lines[2]}`;
      // Precinct 13-09 has no county contest; the state's Maui County report includes it.
      const county = r[0] === '13-09' ? 'Maui' : hiCounty.get(r[0]!)!;
      add(out, name, unitByName(st, county), num(r[13]) + num(r[14]));
    }
  } else if (st === 'KY') {
    for (const block of rawText(m.source_id, m.source_file).split('divTableHeading').slice(1)) {
      const county = />\s*([A-Za-z]+)\s*<\/div>/.exec(block)![1]!;
      for (const x of block.matchAll(/candidateCell">\s*([^<]*?)\s*<\/div>[\s\S]*?dataCell">\s*([\d,]+) - /g)) add(out, squash(x[1]), unitByName(st, county), num(x[2]));
    }
  } else if (st === 'MA') {
    const [head, , ...body] = parse(rawText(m.source_id, m.source_file), { relax_column_count: true, skip_empty_lines: true }) as string[][];
    for (const r of body) {
      if (r[0] === 'TOTALS') continue;
      for (let c = 3; c < head!.length - 2; c++) add(out, squash(head![c]), unitByName(st, maTown.get(squash(r[0]))!), num(r[c]));
    }
  } else if (st === 'ND') {
    const list = JSON.parse(rawText(m.source_id, 'contests.json')) as { response: { contests: Record<string, { contestName: string; choices: Record<string, { name: string }> }> } };
    const election = JSON.parse(rawText(m.source_id, 'election.json')) as { response: { districts: { counties: Record<string, { locationName: string }> } } };
    const results = JSON.parse(rawText(m.source_id, m.source_file)) as { response: { contests: Record<string, { locations: Record<string, { choices: { choiceID: string; totalVotes: number }[] }> }> } };
    const [id, contest] = Object.entries(list.response.contests).find(([, c]) => c.contestName === m.source_contest)!;
    for (const [loc, t] of Object.entries(results.response.contests[id]!.locations)) {
      const unit = unitByName(st, election.response.districts.counties[loc]!.locationName);
      for (const c of t.choices) add(out, squash(contest.choices[c.choiceID]!.name), unit, c.totalVotes);
    }
  } else if (st === 'WV') {
    const xml = readZip(rawBytes(m.source_id, m.source_file))[0]!.data.toString('utf8');
    const contest = xml.split('<Contest ').find((c) => c.includes(`text="${m.source_contest}"`))!;
    for (const choice of contest.split('<Choice ').slice(1)) {
      const name = /text="([^"]*)"/.exec(choice)![1]!.replace(/&quot;/g, '"');
      for (const x of choice.matchAll(/<County name="([^"]+)" votes="(\d+)"/g)) add(out, name, unitByName(st, x[1]!), num(x[2]));
    }
  } else if (st === 'WY') {
    const start = wySheet[2]!.findIndex((c) => squash(c) === m.source_contest);
    for (let c = start; c < wySheet[3]!.length; c++) {
      const label = squash(wySheet[3]![c]);
      for (const r of wySheet.slice(4)) {
        if (!r?.[0] || r[0] === 'Total') continue;
        if (!/^(Over|Under)votes$/.test(label)) add(out, label.replace(/ \([A-Z]\)$/, ''), unitByName(st, String(r[0])), num(r[c]));
      }
      if (label === 'Undervotes') break;
    }
    for (const k of [...out.keys()]) if (/^(Over|Under)votes$/.test(k)) out.delete(k);
  } else if (st === 'NH') {
    const rows = sheetsOf(m.source_id, m.source_file)[0]!.rows;
    const head = rows[2]!;
    for (const r of rows.slice(3)) {
      if (!r?.[0] || r[0] === 'TOTALS') continue;
      for (let c = 1; c < head.length; c++) if (head[c]) add(out, squash(head[c]).replace(/, [a-z]+$/, ''), unitByName(st, String(r[0])), num(r[c]));
    }
  } else {
    // Montana and Oregon: the sheet whose header row starts with the contest title.
    const isHeader = isGridHeader(m.source_contest);
    const sheet = sheetsOf(m.source_id, m.source_file).find((s) => s.rows.some(isHeader))!.rows;
    const h = sheet.findIndex(isHeader);
    const first = st === 'OR' ? 3 : 2;
    for (const r of sheet.slice(h + 1)) {
      if (!r?.[1] || r[1] === 'TOTALS') continue;
      for (let c = first; c < sheet[h]!.length; c++) add(out, squash(String(sheet[h]![c]).split(/\r?\n/)[0]), unitByName(st, String(r[1])), num(r[c]));
    }
  }
  return out;
}

const mapRow = (id: string) => map.find((x) => x.race_id === id)!;
const sum = (v: (number | null)[]) => v.reduce<number>((s, x) => s + (x ?? 0), 0);
/** Votes of the candidate in `group` for each county of a race. */
function byCounty(id: string, group: string): Map<string, number | null> {
  const r = raceFile(meta(id));
  const k = r.candidates.findIndex((c) => c.group === group);
  return new Map(r.units.map((u, i) => [u, r.votes[k]![i]!]));
}

describe('Phase 17 states on the map', () => {
  it('has the expected races per state, each covering every county (Kalawao blank, never zero)', () => {
    for (const [st, [nUnits, nRaces]] of Object.entries(DONE)) {
      const mine = races.filter((r) => r.state_po === st);
      expect(mine, st).toHaveLength(nRaces);
      const want = units.filter((u) => u.state_po === st).map((u) => u.unit_id).sort();
      expect(want, st).toHaveLength(nUnits);
      for (const m of mine) {
        const r = raceFile(m);
        expect(r.units, m.race_id).toEqual(want);
        expect(m.unit_count, m.race_id).toBe(nUnits);
        if (st !== 'HI') {
          expect(() => assertComplete(r), m.race_id).not.toThrow();
          continue;
        }
        const k = r.units.indexOf('15005');
        for (const col of [...r.votes, r.other_votes, r.total_votes]) {
          expect(col[k], m.race_id).toBeNull();
          expect(col.filter((v) => v === null), m.race_id).toHaveLength(1);
        }
      }
    }
  });

  it('every race passed Tier 1 with no difference, is unofficial, and names a state election office source', () => {
    expect(races).toHaveLength(36);
    for (const m of races) {
      expect(m.validation, m.race_id).toEqual({ tier1: 'pass', tier2: 'pending', max_diff_pct: 0 });
      expect(m.status, m.race_id).toBe('unofficial');
      expect(m.source_ids, m.race_id).toEqual([SOURCE[m.state_po]]);
      expect(m.source_label, m.race_id).toMatch(/Secretary of|Office of Elections|Board of Elections/);
      expect(m.method_note, m.race_id).toMatch(/Unofficial here until certification is checked\.$/);
    }
  });

  it('every county value of every race equals a recount from the raw state files', () => {
    for (const m of races) {
      const r = raceFile(m);
      const got = recount(mapRow(m.race_id));
      const named = [...got.keys()].filter((n) => !WRITE_IN.test(n)).sort();
      expect(r.candidates.map((c) => c.name).sort(), m.race_id).toEqual(named);
      const at = (name: string) => r.units.map((u) => got.get(name)!.get(u) ?? null);
      r.candidates.forEach((c, k) => expect(r.votes[k], `${m.race_id} ${c.name}`).toEqual(at(c.name)));
      const other = [...got.keys()].find((n) => WRITE_IN.test(n));
      const blank = (u: string) => (u === '15005' ? null : 0);
      expect(r.other_votes, m.race_id).toEqual(other === undefined ? r.units.map(blank) : at(other));
    }
  }, 60_000);

  it('major-party candidates are grouped as such', () => {
    // Races with no candidate of that party at all: nonpartisan contests, two Wyoming offices with only a Republican,
    // and two contests whose source lists no Republican.
    const noDem = ['2026-MT-supreme-court-seat-4-gen', '2026-ND-superintendent-unexpired-gen', '2026-ND-supreme-court-gen', '2026-ND-supreme-court-unexpired-gen', '2026-WY-auditor-gen', '2026-WY-treasurer-gen'];
    const noRep = ['2026-DC-mayor-gen', '2026-MA-auditor-gen', '2026-MT-supreme-court-seat-4-gen', '2026-ND-superintendent-unexpired-gen', '2026-ND-supreme-court-gen', '2026-ND-supreme-court-unexpired-gen'];
    expect(races.filter((m) => !m.has_dem).map((m) => m.race_id).sort()).toEqual(noDem);
    expect(races.filter((m) => !m.has_rep).map((m) => m.race_id).sort()).toEqual(noRep);
  });

  it('DC statehood delegation seats are not labeled as U.S. Senate or House races', () => {
    const dc = races.filter((r) => r.state_po === 'DC');
    expect(dc.map((r) => r.office).sort()).toEqual(['attorney-general', 'council-at-large', 'council-chair', 'mayor', 'statehood-representative', 'statehood-senator']);
    for (const m of dc) expect(m.method_note, m.race_id).toMatch(/first-choice/);
    for (const m of dc.filter((r) => r.office.startsWith('statehood'))) expect(m.office_label).toMatch(/statehood delegation/);
  });

  it('statewide totals in the pinned snapshot (first two candidates, D then R or by votes)', () => {
    const sums = (id: string) => raceFile(meta(id)).votes.slice(0, 2).map(sum);
    expect(sums('2026-DC-mayor-gen')).toEqual([193348, 23103]);
    expect(sums('2026-HI-governor-gen')).toEqual([279445, 105258]);
    expect(sums('2026-KY-us-senate-gen')).toEqual([612357, 784869]);
    expect(sums('2026-MA-governor-gen')).toEqual([1691156, 930508]);
    expect(sums('2026-MT-us-senate-gen')).toEqual([59984, 235693]);
    expect(sums('2026-ND-attorney-general-gen')).toEqual([83925, 148603]);
    expect(sums('2026-NH-us-senate-gen')).toEqual([356425, 268682]);
    expect(sums('2026-OR-governor-gen')).toEqual([1061773, 868479]);
    expect(sums('2026-WV-us-senate-gen')).toEqual([173656, 266772]);
    expect(sums('2026-WY-governor-gen')).toEqual([27472, 128496]);
  });
});

describe('checks against a second official document', () => {
  it('Hawaii: each county equals the Office of Elections county summary report', () => {
    const D = byCounty('2026-HI-governor-gen', 'D');
    const R = byCounty('2026-HI-governor-gen', 'R');
    for (const [file, county] of [['coh.pdf', 'Hawaii'], ['cch.pdf', 'Honolulu'], ['cok.pdf', 'Kauai'], ['com.pdf', 'Maui']] as const) {
      const words = pdfText(rawBytes('hi-oe-2026', file));
      const from = words.indexOf('Governor and Lieutenant Governor');
      const to = words.indexOf('Blank Votes:', from);
      expect(from, file).toBeGreaterThanOrEqual(0);
      // Vote counts are the numbers printed just before each percentage; the report lists the Democratic ticket first.
      const votes = words.slice(from, to).filter((w, i, all) => /^[\d,]+$/.test(w) && /%$/.test(all[i + 1] ?? '')).map(num);
      const unit = unitByName('HI', county);
      expect([D.get(unit), R.get(unit)], county).toEqual(votes);
    }
  });

  it('Hawaii: every precinct alias matches the county contests on that precinct’s ballot', () => {
    const aliases = csv<{ source_id: string; source_label: string; unit_id: string }>(read('data/crosswalk/aliases.csv')).filter((a) => a.source_id === 'hi-oe-2026');
    const precincts = [...new Set(hiDetail.map((r) => r[0]!))].filter((p) => !/^OS /.test(p)).sort();
    expect(aliases.map((a) => a.source_label).sort()).toEqual(precincts);
    for (const a of aliases) {
      if (a.source_label === '13-09') continue; // checked below
      expect(a.unit_id, a.source_label).toBe(unitByName('HI', hiCounty.get(a.source_label)!));
    }
    // 13-09 is the one precinct with no county contest. The Maui report check above only balances with it in Maui.
    expect(precincts.filter((p) => !hiCounty.has(p))).toEqual(['13-09']);
    expect(aliases.find((a) => a.source_label === '13-09')!.unit_id).toBe('15009');
    const d = hiDetail.filter((r) => r[0] === '13-09' && r[6] === '43' && r[10]!.startsWith('(D)'));
    expect(sum(d.map((r) => num(r[13]) + num(r[14])))).toBeGreaterThan(0);
  });

  it('New Hampshire: the town spreadsheets add up to the county summary', () => {
    for (const [slug, id] of [['governor', '2026-NH-governor-gen'], ['us-senator', '2026-NH-us-senate-gen']] as const) {
      const r = raceFile(meta(id));
      const summary = sheetsOf('nh-sos-2026', `2026-ge-${slug}-summary.xlsx`)[0]!.rows;
      for (const county of units.filter((u) => u.state_po === 'NH')) {
        const rows = sheetsOf('nh-sos-2026', `2026-ge-${slug}-${county.name.toLowerCase()}.xlsx`)[0]!.rows;
        const h = rows.findIndex((x) => squash(x?.[0]).toUpperCase() === `${county.name.toUpperCase()} COUNTY`);
        expect(h, county.name).toBeGreaterThanOrEqual(0);
        r.candidates.forEach((c, k) => {
          const col = rows[h]!.findIndex((x) => squash(x).startsWith(`${c.name},`));
          expect(squash(summary[2]![col]), c.name).toMatch(c.name);
          let towns = 0;
          // The town rows end at the first totals row; a county file may go on with a recount or notes below it.
          for (const x of rows.slice(h + 1)) {
            if (/^TOTALS?$/i.test(squash(x?.[0]))) break;
            if (squash(x?.[0]) !== '' && typeof x![col] === 'number') towns += x![col] as number;
          }
          expect(towns, `${id} ${county.name} ${c.name}`).toBe(r.votes[k]![r.units.indexOf(county.unit_id)]);
        });
      }
    }
  });

  it('Massachusetts: 351 towns, each on one county page, and the Governor county sums equal the pages’ county totals', () => {
    expect(maTown.size).toBe(351);
    const r = raceFile(meta('2026-MA-governor-gen'));
    for (const c of maCounties) {
      const cells = [...maPage(c).split('>County Totals<')[1]!.split('</tr>')[0]!.matchAll(/>([\d,]+)(?:<\/div>)?<\/td>/g)].map((x) => num(x[1]));
      const i = r.units.indexOf(unitByName('MA', c));
      // Page columns: three tickets, all others, blanks, total.
      expect(cells, c).toHaveLength(6);
      expect([...r.votes.map((v) => v[i]), r.other_votes[i]], c).toEqual(cells.slice(0, 4));
    }
  });

  it('Kentucky: the parties used match the ones printed in an official county recap', () => {
    const words = pdfText(rawBytes('ky-sbe-2026', 'recap-Adair.pdf'));
    const r = raceFile(meta('2026-KY-us-senate-gen'));
    for (const c of r.candidates) {
      const at = words.indexOf(c.name);
      expect(at, c.name).toBeGreaterThanOrEqual(0);
      expect(words[at + 1], c.name).toBe(c.party);
    }
  });

  it('Oregon: county sums equal both the TOTALS row and the CSV totals', () => {
    for (const m of map.filter((x) => x.source_id === 'or-sos-2026')) {
      const counted = recount(m);
      const totals = csv<Record<string, string>>(rawText(m.source_id, m.source_file.replace('.xlsx', '.csv')), { relax_column_count: true }).filter(
        (r) => r.ContestName === m.source_contest,
      );
      expect(totals.length).toBe(counted.size);
      for (const t of totals) expect(sum([...counted.get(t.CandidateName!)!.values()]), `${m.race_id} ${t.CandidateName}`).toBe(num(t.CandidateVotes));
    }
  });

  it('Montana: county sums equal each sheet’s TOTALS row', () => {
    for (const m of map.filter((x) => x.source_id === 'mt-sos-2026')) {
      const counted = recount(m);
      const isHeader = isGridHeader(m.source_contest);
      const sheet = sheetsOf(m.source_id, m.source_file).find((s) => s.rows.some(isHeader))!.rows;
      const head = sheet.find(isHeader)!;
      const totals = sheet.find((r) => r?.[1] === 'TOTALS')!;
      for (let c = 2; c < head.length; c++) expect(sum([...counted.get(squash(String(head[c]).split(/\r?\n/)[0]))!.values()]), m.race_id).toBe(num(totals[c]));
    }
  });
});

describe('Phase 17 sources and coverage', () => {
  it('every file in the Phase 17 snapshots came from the election office or the service it links to', () => {
    for (const source of Object.values(SOURCE)) {
      const urls = (JSON.parse(rawText(source, 'SOURCE.json')) as { urls: string[] }).urls;
      expect(urls.length, source).toBeGreaterThan(0);
      for (const u of urls) expect(OFFICIAL_HOSTS, `${source} ${u}`).toContain(new URL(u).hostname);
    }
  });

  it('Illinois, Maine, Mississippi, Nevada, New York and Tennessee are pending, with a written reason and no 2026 race', () => {
    for (const st of PENDING) {
      expect(manifest.races.filter((r) => r.year === 2026 && r.state_po === st), st).toEqual([]);
      const rows = manifest.coverage.filter((c) => c.year === 2026 && c.state_po === st);
      expect(rows, st).toHaveLength(1);
      expect(rows[0]!.state, st).toBe('pending');
      expect(rows[0]!.note, st).toMatch(/^Pending: on 2026-11-27 /);
      expect(rows[0]!.note.length, st).toBeGreaterThan(80);
    }
  });

  it('the coverage document shows every Phase 17 state as ok or pending, and none is left waiting for Phase 17', () => {
    const doc = read('docs/coverage-2026.md');
    const status = (st: string) => doc.split('\n').find((l) => l.startsWith(`| ${st} |`))!.split('|')[2]!.trim();
    for (const st of Object.keys(DONE)) expect(status(st), st).toBe('ok');
    for (const st of PENDING) expect(status(st), st).toBe('pending');
    expect(doc).not.toMatch(/Planned for Phase 17/);
  });
});
