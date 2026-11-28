import { describe, expect, it } from 'vitest';
import {
  MOSAIC_LABEL,
  midtermYear,
  mosaicRace,
  mustDisclose,
  nationalStatus,
  nationalTotals,
  noteLines,
  presidentYear,
  raceLines,
  selectRaces,
  sourceLines,
  type StatePick,
} from '../../src/domain/mosaic.ts';
import type { RaceFile, RaceMeta } from '../../src/domain/types.ts';
import {
  LIVE_URL,
  nationalMode,
  nationalShareUrl,
  parseNationalUrl,
  serializeNationalUrl,
  type NationalUrlState,
} from '../../src/domain/urlState.ts';
import { buildNationalExportSvg, type NationalExportInput } from '../../src/ui/export.ts';
import { legendModel } from '../../src/ui/legend.ts';
import { rawScale } from '../../src/domain/scales.ts';

function meta(state: string, year: number, office: string, extra: Partial<RaceMeta> = {}): RaceMeta {
  const seat = extra.seat ?? null;
  const label: Record<string, string> = { president: 'President', 'us-senate': 'U.S. Senate', governor: 'Governor' };
  return {
    race_id: `${year}-${state}-${office}${seat ? `-${seat}` : ''}-${extra.stage ?? 'gen'}`,
    year,
    election_date: `${year}-11-03`,
    state_po: state,
    office,
    office_label: (label[office] ?? office) + (seat === 'special' ? ' (special)' : ''),
    seat,
    stage: 'gen',
    status: 'unofficial',
    as_of: '2026-11-06',
    source_ids: ['x'],
    source_label: 'Source',
    file: 'x.json',
    unit_count: 1,
    has_dem: true,
    has_rep: true,
    method_note: null,
    validation: { tier1: 'pass', tier2: 'pending', max_diff_pct: 0 },
    ...extra,
  };
}

/** One state per case: both offices, one of each, a special seat, and neither. */
const RACES: RaceMeta[] = [
  meta('AA', 2026, 'governor'),
  meta('AA', 2026, 'us-senate'),
  meta('BB', 2026, 'governor'),
  meta('CC', 2026, 'us-senate'),
  meta('DD', 2026, 'us-senate', { seat: 'special' }),
  meta('DD', 2026, 'governor'),
  meta('EE', 2026, 'attorney-general'),
  meta('EE', 2024, 'us-senate'),
  meta('EE', 2024, 'president', { status: 'certified', as_of: '2024-12-01' }),
  meta('AA', 2024, 'president', { status: 'certified', as_of: '2024-12-01' }),
];
const STATES = ['AA', 'BB', 'CC', 'DD', 'EE'];
const ids = (picks: StatePick[]) => Object.fromEntries(picks.map((p) => [p.state, p.race?.race_id ?? null]));

describe('mosaic selection rule', () => {
  it('Senate first: U.S. Senate, else Governor, else no data', () => {
    expect(ids(selectRaces('mosaic', RACES, STATES, [], 'senate'))).toEqual({
      AA: '2026-AA-us-senate-gen',
      BB: '2026-BB-governor-gen',
      CC: '2026-CC-us-senate-gen',
      DD: '2026-DD-us-senate-special-gen',
      EE: null,
    });
  });

  it('Governor first: Governor, else U.S. Senate, else no data', () => {
    expect(ids(selectRaces('mosaic', RACES, STATES, [], 'governor'))).toEqual({
      AA: '2026-AA-governor-gen',
      BB: '2026-BB-governor-gen',
      CC: '2026-CC-us-senate-gen',
      DD: '2026-DD-governor-gen',
      EE: null,
    });
  });

  it('prefers the regular Senate seat over a special one, and never uses a runoff', () => {
    const rs = [meta('FF', 2026, 'us-senate', { seat: 'special' }), meta('FF', 2026, 'us-senate')];
    expect(mosaicRace(rs, 2026, 'senate')?.race_id).toBe('2026-FF-us-senate-gen');
    expect(mosaicRace([meta('FF', 2026, 'us-senate', { stage: 'runoff' })], 2026, 'senate')).toBeNull();
  });

  it('uses only the midterm year, even where an earlier year has the office', () => {
    expect(midtermYear(RACES)).toBe(2026);
    expect(presidentYear(RACES)).toBe(2024);
    expect(selectRaces('mosaic', RACES, ['EE'], [], 'senate')[0]!.race).toBeNull();
  });

  it('says why a state has no data, with the coverage note for that year and office only', () => {
    const cov = [
      { year: 2026, state_po: 'EE', office: 'all', state: 'pending', note: 'Waiting for the file.' },
      { year: 2026, state_po: 'EE', office: 'auditor', state: 'partial', note: 'Auditor note.' },
      { year: 2024, state_po: 'EE', office: 'president', state: 'partial', note: 'Old note.' },
    ];
    const reason = selectRaces('mosaic', RACES, ['EE'], cov, 'senate')[0]!.reason!;
    expect(reason).toContain('No 2026 U.S. Senate or Governor race');
    expect(reason).toContain('Waiting for the file.');
    expect(reason).not.toMatch(/Auditor note|Old note/);
    const pres = selectRaces('president', RACES, ['BB'], [{ year: 2024, state_po: 'BB', office: 'president', state: 'partial', note: 'Short of the state total.' }], 'senate')[0]!;
    expect(pres.race).toBeNull();
    expect(pres.reason).toMatch(/No 2024 President result.*Short of the state total\./);
  });

  it('lists which race each state shows', () => {
    expect(raceLines(selectRaces('mosaic', RACES, STATES, [], 'senate'))).toEqual([
      { label: 'U.S. Senate', states: ['AA', 'CC'] },
      { label: 'U.S. Senate (special)', states: ['DD'] },
      { label: 'Governor', states: ['BB'] },
      { label: 'No data', states: ['EE'] },
    ]);
  });
});

function file(units: string[], d: number[], r: number[], t: number[], aligned: 'D' | null = null): RaceFile {
  return {
    schema_version: 1,
    race_id: 'x',
    units,
    candidates: [
      { candidate_id: 'd', name: 'D', party: aligned ? 'IND' : 'DEM', group: aligned ? 'I' : 'D', aligned },
      { candidate_id: 'r', name: 'R', party: 'REP', group: 'R', aligned: null },
    ],
    votes: [d, r],
    other_votes: units.map(() => 0),
    total_votes: t,
  };
}

describe('national totals', () => {
  const picks = selectRaces('president', RACES, ['AA', 'BB', 'EE'], [], 'senate');
  const files = new Map([
    ['AA', file(['01001', '01999'], [10, 1], [20, 2], [31, 3])],
    ['EE', file(['05001'], [100], [50], [150])],
  ]);

  it('sums raw votes across states in President mode, including votes tied to no county', () => {
    expect(nationalTotals('president', picks, files)).toEqual({ d: 111, r: 72, t: 184, states: ['AA', 'EE'], excluded: ['BB'] });
  });

  it('never exists in Mosaic mode', () => {
    expect(nationalTotals('mosaic', picks, files)).toBeNull();
    expect(nationalTotals('mosaic', selectRaces('mosaic', RACES, STATES, [], 'senate'), files)).toBeNull();
  });

  it('counts a state whose file did not load as left out', () => {
    expect(nationalTotals('president', picks, new Map([['AA', files.get('AA')!]]))?.excluded).toEqual(['BB', 'EE']);
  });
});

describe('status, sources and disclosures', () => {
  it('is unofficial if any shown race is, dated by the latest unofficial one', () => {
    const picks = selectRaces('mosaic', [meta('AA', 2026, 'us-senate', { as_of: '2026-11-06' }), meta('BB', 2026, 'governor', { as_of: '2026-11-27' }), meta('CC', 2026, 'governor', { status: 'certified', as_of: '2026-12-30' })], ['AA', 'BB', 'CC'], [], 'senate');
    expect(nationalStatus(picks)).toEqual({ unofficial: true, asOf: '2026-11-27', count: 2, total: 3 });
    expect(nationalStatus(selectRaces('president', RACES, ['AA'], [], 'senate')).unofficial).toBe(false);
  });

  it('groups states that share a source or a note', () => {
    const picks = selectRaces('mosaic', [meta('AA', 2026, 'us-senate', { method_note: 'Same.' }), meta('BB', 2026, 'governor', { method_note: 'Same.' })], ['AA', 'BB'], [], 'senate');
    expect(sourceLines(picks)).toEqual(['AA, BB: Source (unofficial, as of 2026-11-06).']);
    expect(noteLines(picks)).toEqual(['AA, BB: Same.']);
  });

  it('carries into a picture the notes for owner-chosen alignment and first-round counts only', () => {
    const rs = [
      meta('AA', 2026, 'us-senate', { method_note: 'Owner choice.' }),
      meta('BB', 2026, 'us-senate', { method_note: 'These are first-round votes.' }),
      meta('CC', 2026, 'us-senate', { method_note: 'No write-in line.' }),
    ];
    const picks = selectRaces('mosaic', rs, ['AA', 'BB', 'CC'], [], 'senate');
    const one = file(['1'], [1], [1], [2]);
    const files = new Map([['AA', file(['1'], [1], [1], [2], 'D')], ['BB', one], ['CC', one]]);
    expect(mustDisclose(picks, files).map((p) => p.state)).toEqual(['AA', 'BB']);
  });
});

describe('national links', () => {
  it('round-trips every mode, metric, basis and preference', () => {
    for (const mode of ['president', 'mosaic'] as const)
      for (const metric of ['margin', 'raw_margin'] as const)
        for (const basis of ['total', 'two_party'] as const)
          for (const prefer of ['senate', 'governor'] as const) {
            const s: NationalUrlState = { mode, metric, basis, prefer: mode === 'mosaic' ? prefer : 'senate' };
            const q = serializeNationalUrl(s);
            expect(nationalMode(q)).toBe(mode);
            expect(parseNationalUrl(q, mode)).toEqual({ state: s, notices: [] });
          }
  });

  it('links to the live site and omits the preference in President mode', () => {
    const url = nationalShareUrl({ mode: 'president', metric: 'margin', basis: 'total', prefer: 'governor' });
    expect(url).toBe(`${LIVE_URL}?v=1&mode=president&metric=margin&basis=total`);
  });

  it('is a state view without a known mode', () => {
    expect(nationalMode('')).toBeNull();
    expect(nationalMode('?state=TX')).toBeNull();
    expect(nationalMode('?mode=bogus')).toBeNull();
  });

  it('falls back with a notice on invalid values and never throws', () => {
    const p = parseNationalUrl('?v=9&mode=mosaic&metric=margin_swing&basis=zz&prefer=house&g=48085', 'mosaic');
    expect(p.state).toEqual({ mode: 'mosaic', metric: 'margin', basis: 'total', prefer: 'senate' });
    expect(p.notices).toHaveLength(5);
  });
});

describe('national export', () => {
  const legend = legendModel('margin', { edges: [1, 3], palette: 'partisan', unit: 'pts' }, 'total', '', '');
  const input: NationalExportInput = {
    title: 'A mosaic',
    subtitle: 'Blue and red.',
    banner: MOSAIC_LABEL,
    statusText: 'UNOFFICIAL as of 2026-11-27',
    unofficial: true,
    mapMarkup: '<path d="M0 0h1v1z" fill="#123456"/>',
    legend,
    blocks: [{ heading: 'Which race each state shows', lines: ['Governor (1): AA'] }],
    notes: ['AA: a disclosure <here>.'],
    sources: ['AA: Source (unofficial, as of 2026-11-06).'],
    url: `${LIVE_URL}?v=1&mode=mosaic`,
  };
  const text = (svg: string) => svg.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

  it('contains the title, label, status, legend, races, disclosures, sources and link', () => {
    const t = text(buildNationalExportSvg(input).svg);
    for (const part of ['A mosaic', MOSAIC_LABEL, 'UNOFFICIAL as of 2026-11-27', legend.title, 'Missing', 'Governor (1): AA', 'a disclosure &lt;here&gt;.', 'Sources: AA: Source', 'mode=mosaic']) {
      expect(t).toContain(part);
    }
    expect(buildNationalExportSvg(input).svg).not.toMatch(/href=|url\(http/);
  });

  it('has no mosaic label without a banner', () => {
    expect(text(buildNationalExportSvg({ ...input, banner: null }).svg)).not.toContain('Mosaic:');
  });

  it('grows to fit long sources instead of cutting them off', () => {
    const many = Array.from({ length: 60 }, (_, i) => `S${i}: a very long source label that goes on and on, repeated for many states (unofficial, as of 2026-11-06).`);
    const out = buildNationalExportSvg({ ...input, sources: many });
    expect(out.height).toBeGreaterThan(1000);
    const baselines = [...out.svg.matchAll(/<text [^>]*y="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(Math.max(...baselines)).toBeLessThan(out.height);
    expect(text(out.svg)).toContain('S59:');
    expect(out.svg).toContain(`viewBox="0 0 1600 ${out.height}"`);
  });

  it('abbreviates national vote ticks so millions do not overlap', () => {
    const labels = legendModel('raw_margin', rawScale(1_200_000, 'partisan'), 'total', '', '', undefined, undefined, true).gradient!.ticks.map((t) => t.label);
    expect(labels).toContain('+1M');
    expect(labels).toContain('−100k');
    expect(labels).toContain('+100');
    // State views are unchanged.
    expect(legendModel('raw_margin', rawScale(1_200_000, 'partisan'), 'total', '', '').gradient!.ticks.map((t) => t.label)).toContain('+1,000,000');
  });
});
