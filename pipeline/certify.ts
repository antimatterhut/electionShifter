// When may a race be `certified`? Only with a recorded certification source and date in race_map.csv and a passing
// Tier 2 check against reference totals that qualify (MASTER_PLAN Phase 19, §6). Pure; no file access.
import type { RaceMapRow, ReferenceRow } from './types.ts';

/** The community feed (D-060). Its statewide rows come with its county rows, so it can never be an independent total. */
const COMMUNITY_FEED = 'pushbuild/us-2026-election-results';
/** Wording that says a result is not final. A certified race may not carry it on the page. */
const NOT_FINAL = /unofficial|semi-official|election[- ]night|until certification/i;

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const isWebAddress = (s: string) => /^https:\/\/\S+$/.test(s);
const certificationRecorded = (m: RaceMapRow) => (m.certified_source ?? '') !== '' || (m.certified_date ?? '') !== '';

/** True when race_map.csv records a certification source or date for the race: it must then pass, or the build fails. */
export const claimsCertification = (m: RaceMapRow): boolean => m.status === 'certified' && certificationRecorded(m);

/** Mistakes in race_map.csv that can be seen without reading any results. */
export function mapProblems(map: readonly RaceMapRow[]): string[] {
  const out: string[] = [];
  for (const m of map) {
    const bad = (what: string) => out.push(`${m.race_id}: ${what}`);
    if (m.status !== 'certified' && m.status !== 'unofficial') bad(`status "${m.status}" must be certified or unofficial`);
    if (!isIsoDate(m.as_of)) bad(`as_of "${m.as_of}" is not a date (YYYY-MM-DD)`);
    if (m.status !== 'certified' && certificationRecorded(m)) bad('certified_source and certified_date must be empty unless status is certified');
  }
  return out;
}

/**
 * Why a race that is about to be shown as certified lacks the evidence for it; empty when it has all of it. The Tier 2
 * comparison itself is in validate.ts. `countyFileUrl` is the address the county values were read from, if known.
 */
export function certificationProblems(m: RaceMapRow, refs: readonly ReferenceRow[], countyFileUrl: string | null): string[] {
  const out: string[] = [];
  const source = m.certified_source ?? '';
  const date = m.certified_date ?? '';
  if (source === '') out.push('race_map.csv has no certified_source');
  else if (!isWebAddress(source)) out.push(`certified_source "${source}" is not an https address`);
  if (date === '') out.push('race_map.csv has no certified_date');
  else if (!isIsoDate(date)) out.push(`certified_date "${date}" is not a date (YYYY-MM-DD)`);
  else if (date < m.election_date) out.push(`certified_date ${date} is before the election (${m.election_date})`);
  // Feed counties are copied while counting goes on, so they must have been taken on or after the certification.
  else if (m.source_id.startsWith('pushbuild') && m.as_of < date) {
    out.push(`county results are as of ${m.as_of}, before the certification on ${date}; refresh the data first`);
  }
  if (NOT_FINAL.test(`${m.source_label} ${m.method_note}`)) out.push('source_label or method_note still says the result is not final');

  const mine = refs.filter((r) => r.race_id === m.race_id);
  if (mine.length === 0) out.push('statewide_totals.csv has no total for this race, so there is no Tier 2 check');
  for (const r of mine) {
    const bad = (what: string) => out.push(`statewide_totals.csv ${r.candidate_match}: ${what}`);
    if (r.status !== 'certified') bad(`status is "${r.status}", not certified`);
    if (!isIsoDate(r.retrieved)) bad(`retrieved "${r.retrieved}" is not a date (YYYY-MM-DD)`);
    if (!isWebAddress(r.source_url)) bad(`source_url "${r.source_url}" is not an https address`);
    else if (r.source_url === countyFileUrl) bad('the total comes from the same file as the county values, so it is not independent');
    else if (r.source_url.includes(COMMUNITY_FEED)) bad('the community feed cannot be an independent total');
  }
  return [...new Set(out)];
}
