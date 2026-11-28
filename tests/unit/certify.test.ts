import { describe, expect, it } from 'vitest';
import { certificationProblems, claimsCertification, isIsoDate, mapProblems } from '../../pipeline/certify.ts';
import type { RaceMapRow, ReferenceRow } from '../../pipeline/types.ts';

const row = (over: Partial<RaceMapRow> = {}): RaceMapRow => ({
  source_id: 'pushbuild-2026',
  source_file: 'zz.csv',
  source_contest: 'GOVERNOR',
  race_id: '2026-ZZ-governor-gen',
  year: '2026',
  election_date: '2026-11-03',
  state_po: 'ZZ',
  office: 'governor',
  office_label: 'Governor',
  seat: '',
  stage: 'gen',
  status: 'certified',
  as_of: '2026-12-09',
  source_label: 'State results after the canvass',
  method_note: '',
  certified_source: 'https://example.gov/canvass.pdf',
  certified_date: '2026-12-08',
  ...over,
});
const ref = (over: Partial<ReferenceRow> = {}): ReferenceRow => ({
  race_id: '2026-ZZ-governor-gen',
  candidate_match: 'CAND A',
  votes: '10',
  total_votes: '20',
  status: 'certified',
  source_url: 'https://example.gov/canvass.pdf',
  retrieved: '2026-12-09',
  note: '',
  ...over,
});
const countyFile = 'https://raw.example/zz.csv';
const problems = (m: Partial<RaceMapRow> = {}, refs: ReferenceRow[] = [ref()]) => certificationProblems(row(m), refs, countyFile).join(' | ');

describe('certification evidence', () => {
  it('accepts a recorded source and date with an independent certified total', () => {
    expect(problems()).toBe('');
  });

  it('needs the certification source and date', () => {
    expect(problems({ certified_source: '' })).toMatch(/no certified_source/);
    expect(problems({ certified_date: '' })).toMatch(/no certified_date/);
    expect(problems({ certified_source: undefined, certified_date: undefined })).toMatch(/no certified_source.*no certified_date/);
    expect(problems({ certified_source: 'the news' })).toMatch(/not an https address/);
    expect(problems({ certified_date: '2026-13-01' })).toMatch(/not a date/);
    expect(problems({ certified_date: '2026-11-01' })).toMatch(/before the election/);
  });

  it('needs a Tier 2 total that qualifies', () => {
    expect(problems({}, [])).toMatch(/no total for this race, so there is no Tier 2 check/);
    expect(problems({}, [ref({ race_id: 'other' })])).toMatch(/no Tier 2 check/);
    expect(problems({}, [ref({ status: 'unofficial' })])).toMatch(/status is "unofficial"/);
    expect(problems({}, [ref({ retrieved: '' })])).toMatch(/retrieved/);
    expect(problems({}, [ref({ source_url: '' })])).toMatch(/not an https address/);
    expect(problems({}, [ref({ source_url: countyFile })])).toMatch(/not independent/);
    expect(problems({}, [ref({ source_url: 'https://raw.githubusercontent.com/pushbuild/us-2026-election-results/abc/data/zz.csv' })])).toMatch(/community feed/);
  });

  it('rejects feed counties taken before the certification, but not other sources', () => {
    expect(problems({ as_of: '2026-11-06' })).toMatch(/refresh the data first/);
    expect(problems({ as_of: '2026-11-06', source_id: 'tlc-2024' })).toBe('');
  });

  it('rejects wording that still says the result is not final', () => {
    for (const text of ['Unofficial count', 'semi-official results', 'election night feed', 'until certification is checked']) {
      expect(problems({ source_label: text }), text).toMatch(/not final/);
      expect(problems({ method_note: text }), text).toMatch(/not final/);
    }
  });
});

describe('race_map.csv checks', () => {
  it('allows only the two statuses, ISO dates, and certification fields on certified rows', () => {
    expect(mapProblems([row(), row({ status: 'unofficial', certified_source: '', certified_date: '' })])).toEqual([]);
    expect(mapProblems([row({ status: 'Certified' })])[0]).toMatch(/must be certified or unofficial/);
    expect(mapProblems([row({ as_of: '20261209' })])[0]).toMatch(/not a date/);
    expect(mapProblems([row({ status: 'unofficial' })])[0]).toMatch(/must be empty unless status is certified/);
  });

  it('knows when a certification is claimed', () => {
    expect(claimsCertification(row())).toBe(true);
    expect(claimsCertification(row({ certified_source: '', certified_date: '' }))).toBe(false);
    expect(claimsCertification(row({ status: 'unofficial' }))).toBe(false);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-02-28')).toBe(true);
  });
});
