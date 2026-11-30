import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { fetchAcs } from '../../pipeline/fetch/acs.ts';
import { fetchGaSos } from '../../pipeline/fetch/ga-sos.ts';
import { readXlsx } from '../../pipeline/lib/xlsx.ts';
import { parseAcs } from '../../pipeline/sources/acs.ts';
import { parseFecPresidential } from '../../pipeline/sources/fec.ts';
import { contestNamed, parseResultsPage } from '../../pipeline/sources/ga-sos.ts';
import { xlsxFile } from './state-fixtures.ts';

const tmp = mkdtempSync(join(tmpdir(), 'series-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

/** A made-up results page. */
function page(o: { official?: boolean; total?: number; localities?: string[] } = {}) {
  const t = (text: string) => [{ languageId: 'en', text }];
  return {
    jurisdiction: { name: t('Sample County'), childLocalities: (o.localities ?? []).map((shortName) => ({ shortName })) },
    election: { isOfficialResults: o.official ?? true, asOf: '2026-01-02T03:04:05Z', electionDate: '2026-01-01' },
    ballotItems: [
      {
        name: t('Office One'),
        contestType: 'Candidate',
        voteTotal: o.total ?? 12,
        summaryResults: {
          ballotOptions: [
            { name: t('First Person (I) (Dem)'), voteCount: 7, party: { abbreviation: 'Dem' } },
            { name: t('Second Person (Rep)'), voteCount: 5, party: { abbreviation: 'Rep' } },
          ],
        },
      },
      { name: t('A Question'), contestType: 'Referendum', voteTotal: 3 },
    ],
  };
}

describe('state results page', () => {
  it('reads candidate contests, plain or compressed, without the tags in names', () => {
    for (const body of [bytes(page()), gzipSync(bytes(page()))]) {
      const p = parseResultsPage(body);
      expect(p).toMatchObject({ locality: 'Sample County', official: true, as_of: '2026-01-02', election_date: '2026-01-01' });
      expect(p.contests).toHaveLength(1);
      expect(contestNamed(p, 'Office One').options).toEqual([
        { name: 'First Person', party: 'Dem', votes: 7 },
        { name: 'Second Person', party: 'Rep', votes: 5 },
      ]);
    }
  });

  it('drops a translation that a county adds after a slash', () => {
    const body = page();
    body.ballotItems[0]!.name[0]!.text = 'Office One/ Oficina Uno';
    expect(parseResultsPage(bytes(body)).contests[0]!.name).toBe('Office One');
  });

  it('takes the party from the name when a county leaves the party field blank', () => {
    const body = page();
    const option = body.ballotItems[0]!.summaryResults!.ballotOptions[1]!;
    option.name[0]!.text = 'Second Person (I)(Rep)';
    option.party.abbreviation = '';
    expect(parseResultsPage(bytes(body)).contests[0]!.options[1]).toEqual({ name: 'Second Person', party: 'Rep', votes: 5 });
  });

  it('refuses a contest whose candidates do not add to its total', () => {
    expect(() => parseResultsPage(bytes(page({ total: 13 })))).toThrow(/add to 12, the contest total is 13/);
  });

  it('refuses a contest name that is missing', () => {
    expect(() => contestNamed(parseResultsPage(bytes(page())), 'Office Two')).toThrow(/0 contests/);
  });
});

describe('results fetch', () => {
  it('saves nothing when a county page is not marked official', async () => {
    const root = join(tmp, 'unofficial');
    const get = async (url: string) =>
      bytes(url.includes('/aaa-county/') ? page({ official: false }) : page({ localities: ['aaa-county'] }));
    await expect(fetchGaSos(root, '2026-01-03', get)).rejects.toThrow(/not marked official/);
    expect(existsSync(root)).toBe(false);
  });

  it('refuses a county address that is not a plain file-name part', async () => {
    const get = async () => bytes(page({ localities: ['../escape'] }));
    await expect(fetchGaSos(join(tmp, 'escape'), '2026-01-03', get)).rejects.toThrow(/Unexpected county address/);
  });
});

describe('survey table fetch', () => {
  const key = 'k3y-that-must-not-be-saved';
  const reply = (url: string) => {
    const table = /group\((\w+)\)/.exec(url)![1]!;
    return new Response(JSON.stringify([[`${table}_001E`, `${table}_001M`, 'state', 'county'], ['10', '-555555555', '13', '001']]));
  };

  it('sends the key but saves it nowhere', async () => {
    const asked: string[] = [];
    const dir = await fetchAcs(join(tmp, 'acs'), '2026-01-03', '13', ` ${key} `, async (u) => {
      asked.push(String(u));
      return reply(String(u));
    });
    expect(asked.every((u) => u.endsWith(`&key=${key}`))).toBe(true);
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8')).not.toContain(key);
  });

  it('leaves the key out of error messages', async () => {
    const fail = async (u: unknown) => {
      throw new Error(`connection reset while requesting ${String(u)}`);
    };
    const error = await fetchAcs(join(tmp, 'acs-fail'), '2026-01-03', '13', key, fail).catch((e: Error) => e);
    expect((error as Error).message).toContain('<key>');
    expect((error as Error).message).not.toContain(key);
  });

  it('refuses a web page in place of a table, and a missing key', async () => {
    const html = async () => new Response('<html>Invalid Key</html>');
    await expect(fetchAcs(join(tmp, 'acs-html'), '2026-01-03', '13', key, html)).rejects.toThrow(/failed/);
    await expect(fetchAcs(join(tmp, 'acs-none'), '2026-01-03', '13', '  ')).rejects.toThrow(/CENSUS_API_KEY is not set/);
  });

  it('refuses a "no estimate" code in an estimate column', () => {
    const table = bytes([['B01003_001E', 'state', 'county'], ['-666666666', '13', '001']]);
    expect(() => parseAcs(table, 'B01003')).toThrow(/no estimate/);
  });
});

describe('xlsx sheet choice', () => {
  it('reads only the sheets asked for', () => {
    const file = xlsxFile([{ name: 'Wanted', rows: [['a']] }, { name: 'Other', rows: [['b']] }]);
    expect(readXlsx(file, (n) => n === 'Wanted').map((s) => s.name)).toEqual(['Wanted']);
    expect(readXlsx(file).map((s) => s.name)).toEqual(['Wanted', 'Other']);
  });
});

describe('federal results workbook', () => {
  const states = Array.from({ length: 51 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
  const workbook = (nationalDem: number, label: (s: string, i: number) => string = (s) => s) =>
    xlsxFile([
      {
        name: 'Table 2. Electoral & Pop Vote',
        rows: [
          ['STATE', 'ELECTORAL VOTE', 'ELECTORAL VOTE', 'POPULAR VOTE', 'POPULAR VOTE', 'POPULAR VOTE'],
          ['', 'One (R)', 'Two (D)', 'One (R)', 'Two (D)', 'Total Vote'],
          ...states.map((s, i) => [label(s, i), 1, 0, 30, 20, 55]),
          ['Total:   ', 51, 0, 1530, nationalDem, 2805],
        ],
      },
    ]);

  it('reads the popular-vote columns, not the electoral ones, in either party order', () => {
    const r = parseFecPresidential(workbook(1020));
    expect(r.states.get('AA')).toEqual({ dem: 20, rep: 30, total: 55 });
    expect(r.national).toEqual({ dem: 1020, rep: 1530, total: 2805 });
  });

  it('reads a state label marked with a footnote asterisk', () => {
    const marked = workbook(1020, (s, i) => (i === 0 ? `${s}*` : s));
    expect(parseFecPresidential(marked).states.get('AA')).toEqual({ dem: 20, rep: 30, total: 55 });
  });

  it('refuses a national row that the states do not add to', () => {
    expect(() => parseFecPresidential(workbook(1021))).toThrow(/states add to 1020/);
  });
});
