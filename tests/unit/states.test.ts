import { describe, expect, it } from 'vitest';
import { defaultPair } from '../../src/domain/races.ts';
import { STATE_NAMES, stateName, unitLabel, unitTitle, isUnallocated, unitNoun } from '../../src/domain/states.ts';
import type { RaceMeta } from '../../src/domain/types.ts';

function meta(st: string, year: number, office: string, seat: string | null = null): RaceMeta {
  return {
    race_id: `${year}-${st}-${office}${seat ? `-${seat}` : ''}-gen`,
    year,
    election_date: `${year}-11-03`,
    state_po: st,
    office,
    office_label: office,
    seat,
    stage: 'gen',
    status: 'unofficial',
    as_of: '2026-11-06',
    source_ids: ['x'],
    source_label: 'x',
    file: 'x.json',
    unit_count: 1,
    has_dem: true,
    has_rep: true,
    method_note: null,
    validation: { tier1: 'pass', tier2: 'pending', max_diff_pct: 0 },
  };
}

describe('state names and unit wording', () => {
  it('names the 50 states and DC', () => {
    expect(Object.keys(STATE_NAMES)).toHaveLength(51);
    expect(stateName('VA')).toBe('Virginia');
    expect(stateName('ZZ')).toBe('ZZ');
  });

  it('counties, parishes and independent cities read correctly and stay distinct', () => {
    expect(unitTitle('Collin', 'county', 'TX')).toBe('Collin County');
    expect(unitTitle('Acadia', 'county', 'LA')).toBe('Acadia Parish');
    expect(unitTitle('Fairfax', 'independent_city', 'VA')).toBe('Fairfax (city)');
    expect(unitTitle('Fairfax', 'county', 'VA')).toBe('Fairfax County');
    expect(unitTitle('Capitol', 'planning_region', 'CT')).toBe('Capitol Planning Region');
    expect(unitTitle('Not assigned to a county', 'unallocated', 'RI')).toBe('Not assigned to a county');
    expect(unitTitle('District 7', 'ak_house_district', 'AK')).toBe('House District 7');
    expect(unitTitle('Not assigned to a district', 'unallocated', 'AK')).toBe('Not assigned to a district');
    expect(unitNoun('AK')).toEqual({ one: 'district', many: 'districts', title: 'District' });
    expect(unitNoun('LA').one).toBe('county');
    expect(isUnallocated('02999')).toBe(true);
    expect(isUnallocated('02H39')).toBe(false);
    expect(isUnallocated('48085')).toBe(false);
    expect(unitLabel('Fairfax', 'independent_city')).toBe('Fairfax (city)');
    expect(unitLabel('Fairfax', 'county')).toBe('Fairfax');
  });
});

describe('defaultPair', () => {
  it('Texas keeps the original pair: 2024 President to 2026 Senate', () => {
    const r = [
      meta('TX', 2024, 'president'),
      meta('TX', 2024, 'us-senate'),
      meta('TX', 2026, 'us-senate'),
      meta('TX', 2026, 'governor'),
    ];
    expect(defaultPair(r)).toEqual({ a: '2024-TX-president-gen', b: '2026-TX-us-senate-gen' });
  });

  it('with no earlier president race, compares Governor with Senate', () => {
    const r = [meta('GA', 2026, 'governor'), meta('GA', 2026, 'us-senate'), meta('GA', 2026, 'treasurer')];
    expect(defaultPair(r)).toEqual({ a: '2026-GA-governor-gen', b: '2026-GA-us-senate-gen' });
  });

  it('with no Senate race, Governor is B and another race of the year is A', () => {
    const r = [meta('MD', 2026, 'governor'), meta('MD', 2026, 'attorney-general')];
    expect(defaultPair(r)).toEqual({ a: '2026-MD-attorney-general-gen', b: '2026-MD-governor-gen' });
  });

  it('a state with one race pairs it with itself; no races gives null', () => {
    expect(defaultPair([meta('VA', 2026, 'us-senate')])).toEqual({
      a: '2026-VA-us-senate-gen',
      b: '2026-VA-us-senate-gen',
    });
    expect(defaultPair([])).toBeNull();
  });

  it('a special-election Senate seat is not treated as the regular Senate race', () => {
    const r = [meta('OH', 2026, 'us-senate', 'special'), meta('OH', 2026, 'governor')];
    expect(defaultPair(r)).toEqual({ a: '2026-OH-us-senate-special-gen', b: '2026-OH-governor-gen' });
  });
});
