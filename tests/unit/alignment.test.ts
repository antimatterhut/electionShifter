import { describe, expect, it } from 'vitest';
import { alignmentNote, applyAlignment, type AlignmentRow } from '../../pipeline/alignment.ts';
import { buildRace, partyInfo } from '../../pipeline/normalize.ts';
import type { Row } from '../../pipeline/types.ts';
import { aggregateUnits } from '../../src/domain/aggregate.ts';

describe('party spellings that name a major party', () => {
  it('reads DEMOCRATIC and DFL as Democratic and GOP as Republican', () => {
    expect(partyInfo('DEMOCRATIC')).toMatchObject({ code: 'DEM', group: 'D' });
    expect(partyInfo('Democratic')).toMatchObject({ code: 'DEM', group: 'D' });
    expect(partyInfo('DFL')).toMatchObject({ code: 'DFL', group: 'D' });
    expect(partyInfo('GOP')).toMatchObject({ code: 'REP', group: 'R' });
    expect(partyInfo('DEMOCRATIC/WORKING FAMILIES')).toMatchObject({ code: 'DEM', group: 'D', combined: true });
  });
});

describe('owner-approved party alignment', () => {
  const id = '2026-ZZ-us-senate-gen';
  const row = (candidate: string, party: string, votes: number): Row => ({ race_id: id, unit_id: '1', candidate, party, votes });
  const base = () => buildRace(id, ['1'], [row('Dem Nominee', 'DEM', 10), row('Free Agent', 'IND', 30), row('Rep Nominee', 'REP', 50)]);
  const rows: AlignmentRow[] = [
    { race_id: id, candidate_id: 'free-agent', aligned: 'D', approved: '2026-11-27' },
    { race_id: id, candidate_id: 'dem-nominee', aligned: 'O', approved: '2026-11-27' },
  ];

  it('counts only the aligned candidate on the Democratic side and keeps the source’s party labels', () => {
    const race = applyAlignment(base(), rows);
    const by = Object.fromEntries(race.candidates.map((c) => [c.candidate_id, [c.party, c.group, c.aligned]]));
    expect(by).toEqual({ 'dem-nominee': ['DEM', 'D', 'O'], 'free-agent': ['IND', 'I', 'D'], 'rep-nominee': ['REP', 'R', null] });
    const t = aggregateUnits(race, ['1']).totals!;
    expect([t.d, t.r, t.t, t.hasD, t.hasR]).toEqual([30, 50, 90, true, true]);
  });

  it('changes no votes and leaves other races alone', () => {
    const before = base();
    const race = applyAlignment(before, rows);
    expect([race.votes, race.other_votes, race.total_votes]).toEqual([before.votes, before.other_votes, before.total_votes]);
    expect(before.candidates.every((c) => c.aligned === null)).toBe(true); // the input is not mutated
    expect(applyAlignment(base(), [{ ...rows[0]!, race_id: 'another' }])).toEqual(base());
  });

  it('says on the race what was done, naming each candidate and the listed party', () => {
    expect(alignmentNote(base(), rows)).toBe(
      'Site owner’s choice for margin views, not a party label from the source: Free Agent (listed as IND) counts on the Democratic side; Dem Nominee (listed as DEM) counts on neither side.',
    );
    expect(alignmentNote(base(), [])).toBeNull();
  });

  it('refuses a candidate who is not in the race, a repeated row, an unknown side and a missing approval date', () => {
    expect(() => applyAlignment(base(), [{ ...rows[0]!, candidate_id: 'nobody' }])).toThrow(/not in the race/);
    expect(() => applyAlignment(base(), [rows[0]!, rows[0]!])).toThrow(/twice/);
    expect(() => applyAlignment(base(), [{ ...rows[0]!, aligned: 'X' as 'D' }])).toThrow(/aligned/);
    expect(() => applyAlignment(base(), [{ ...rows[0]!, approved: '' }])).toThrow(/approved/);
  });
});
