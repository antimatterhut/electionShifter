// Every Definition of Done path (DEFINITION_OF_DONE.md), at the /electionShifter/ base path. `npm test` runs this
// against the local build; `npm run test:live` runs the same file against the live site.
//
// Expected numbers are worked out here from the data files the site serves, with this file's own arithmetic, so they
// hold after a data refresh and do not lean on the code under test (only its number formatting).
import { expect, test as base, type Page } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import { fmtCount, fmtMetric, fmtPct, fmtPts, fmtVotes } from '../../src/domain/format.ts';

const LIVE = 'https://antimatterhut.github.io/electionShifter/';

/** Every test also fails on a script error, a console error or a failed request. */
const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
      page.on('pageerror', (e) => problems.push(String(e)));
      page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

interface Meta {
  race_id: string;
  year: number;
  state_po: string;
  office: string;
  office_label: string;
  seat: string | null;
  status: string;
  as_of: string;
  file: string;
  source_label: string;
  method_note: string | null;
  validation: { tier1: string; tier2: string };
}
interface Race {
  units: string[];
  candidates: { candidate_id: string; name: string; group: string; aligned: string | null }[];
  votes: (number | null)[][];
  total_votes: (number | null)[];
}
interface Manifest {
  races: Meta[];
  coverage: { year: number; state_po: string; office: string; state: string; note: string }[];
}
interface Unit {
  unit_id: string;
  state_po: string;
  kind: string;
}

async function get<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`data/v1/${path}`);
  expect(res.ok(), path).toBe(true);
  return (await res.json()) as T;
}
const manifestOf = (page: Page) => get<Manifest>(page, 'manifest.json');
const unitsOf = (page: Page) => get<Unit[]>(page, 'units.json');

async function race(page: Page, id: string): Promise<{ meta: Meta; data: Race; label: string }> {
  const meta = (await manifestOf(page)).races.find((r) => r.race_id === id);
  expect(meta, id).toBeDefined();
  return { meta: meta!, data: await get<Race>(page, meta!.file), label: `${meta!.year} ${meta!.office_label}` };
}

// Independent arithmetic: sum raw votes over units, then compute.
const side = (c: Race['candidates'][number]) => c.aligned ?? c.group;
function sums(r: Race, ids: string[]) {
  let d = 0;
  let rep = 0;
  let t = 0;
  for (const id of ids) {
    const u = r.units.indexOf(id);
    expect(u, id).toBeGreaterThanOrEqual(0);
    t += r.total_votes[u]!;
    r.candidates.forEach((c, i) => {
      if (side(c) === 'D') d += r.votes[i]![u]!;
      if (side(c) === 'R') rep += r.votes[i]![u]!;
    });
  }
  return { d, r: rep, t };
}
const pts = (x: { d: number; r: number; t: number }, twoParty = false) => (100 * (x.d - x.r)) / (twoParty ? x.d + x.r : x.t);
const candidate = (r: Race, name: RegExp) => {
  const found = r.candidates.filter((c) => name.test(c.name));
  expect(found, String(name)).toHaveLength(1);
  return found[0]!;
};
const candVotes = (r: Race, id: string, unit: string) => r.votes[r.candidates.findIndex((c) => c.candidate_id === id)]![r.units.indexOf(unit)]!;

const A = '2024-TX-president-gen';
const B = '2026-TX-us-senate-gen';
const COLLIN = '48085';
const DENTON = '48121';

/** Opens a state view and waits until its map is painted. */
async function open(page: Page, query: string) {
  await page.goto(`./${query}`);
  await expect(page.locator('#title')).not.toBeEmpty();
  await expect(page.locator('#map path[data-fill]').first()).toBeAttached();
}
async function openNational(page: Page, query: string) {
  await page.goto(`./${query}`);
  await expect(page.locator('#map[data-ready]')).toBeAttached({ timeout: 20_000 });
}

/** unit id -> the value text the map announces for it. */
async function mapLabels(page: Page): Promise<Map<string, string>> {
  const rows = await page.$$eval('#map path[data-unit]', (ps) => ps.map((p) => [p.getAttribute('data-unit')!, p.getAttribute('aria-label')!] as const));
  return new Map(rows);
}

/** Every unit's label ends with `<short> <value>` for the value worked out here. */
async function expectEveryUnit(page: Page, r: Race, short: string, value: (unit: string) => string) {
  const labels = await mapLabels(page);
  expect(labels.size).toBe(r.units.length);
  const wrong = r.units.filter((u) => !labels.get(u)?.endsWith(`: ${short} ${value(u)}`));
  expect(wrong.map((u) => `${labels.get(u)} (expected ${value(u)})`)).toEqual([]);
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
}

/* ------------------------------------------------------------------ Comparisons */

test.describe('Comparisons', () => {
  test('any two statewide races of a state can be chosen: every race of every state loads on both sides', async ({ page }) => {
    test.setTimeout(600_000);
    const m = await manifestOf(page);
    const states = [...new Set(m.races.map((r) => r.state_po))].sort();
    let compared = 0;
    for (const st of states) {
      const races = m.races.filter((r) => r.state_po === st);
      await open(page, `?state=${st}`);
      for (let i = 0; i < races.length; i++) {
        const to = races[i]!;
        const from = races[(i + 1) % races.length]!;
        for (const [s, r] of [['a', from], ['b', to]] as const) {
          await page.selectOption(`#year-${s}`, String(r.year));
          await page.selectOption(`#race-${s}`, r.race_id);
        }
        await expect(page.locator('#title')).toContainText(`${to.year} ${to.office_label} vs. ${from.year} ${from.office_label}`);
        // The map is drawn, or the page says why it cannot be.
        await expect(page.locator('#map path[data-fill^="#"]').first().or(page.locator('#not-comparable:not([hidden])'))).toBeAttached();
        await expect(page.locator('#totals table')).toHaveCount(2);
        compared++;
      }
    }
    expect(compared).toBe(m.races.length);
  });

  test('margin swing, raw margin shift and candidate change (raw and %) are right for every Texas county', async ({ page }) => {
    const a = await race(page, A);
    const b = await race(page, B);
    const ids = b.data.units;
    const q = (metric: string) => `?v=1&state=TX&a=${A}&b=${B}&metric=${metric}&basis=total`;
    const one = (r: Race, u: string) => sums(r, [u]);
    const ca = candidate(a.data, /harris/i).candidate_id;
    const cb = candidate(b.data, /talarico/i).candidate_id;

    await open(page, q('margin_swing'));
    await expectEveryUnit(page, b.data, 'swing', (u) => fmtMetric('margin_swing', pts(one(b.data, u)) - pts(one(a.data, u))));
    await open(page, q('raw_shift'));
    await expectEveryUnit(page, b.data, 'raw shift', (u) => fmtMetric('raw_shift', one(b.data, u).d - one(b.data, u).r - (one(a.data, u).d - one(a.data, u).r)));
    await open(page, `${q('candidate_change_raw')}&ca=${ca}&cb=${cb}`);
    await expectEveryUnit(page, b.data, 'candidate change', (u) => fmtMetric('candidate_change_raw', candVotes(b.data, cb, u) - candVotes(a.data, ca, u)));
    await open(page, `${q('candidate_change_pct')}&ca=${ca}&cb=${cb}`);
    await expectEveryUnit(page, b.data, 'candidate change', (u) =>
      fmtMetric('candidate_change_pct', (100 * (candVotes(b.data, cb, u) - candVotes(a.data, ca, u))) / candVotes(a.data, ca, u)),
    );
    expect(ids).toHaveLength(254);
  });

  test('Texas 2026 Senate vs 2024 President is the default view and shows every county', async ({ page }) => {
    await open(page, '');
    await expect(page.locator('#race-a')).toHaveValue(A);
    await expect(page.locator('#race-b')).toHaveValue(B);
    await expect(page.locator('#map path[data-unit]')).toHaveCount(254);
    await expect(page.locator('#map path[data-fill^="#"]')).toHaveCount(254);
  });

  test('Harris (2024) vs Talarico (2026): the page offers both and shows raw and % change', async ({ page }) => {
    const a = await race(page, A);
    const b = await race(page, B);
    const ca = candidate(a.data, /harris/i).candidate_id;
    const cb = candidate(b.data, /talarico/i).candidate_id;
    await open(page, '');
    await page.selectOption('#metric', 'candidate_change_raw');
    await expect(page.locator('#cand-a')).toHaveValue(ca);
    await expect(page.locator('#cand-b')).toHaveValue(cb);
    const diff = candVotes(b.data, cb, COLLIN) - candVotes(a.data, ca, COLLIN);
    await page.locator(`#map path[data-unit="${COLLIN}"]`).focus();
    await expect(page.locator('#tooltip')).toContainText(`${fmtVotes(diff)} votes (${fmtPct((100 * diff) / candVotes(a.data, ca, COLLIN))})`);
    await page.selectOption('#metric', 'candidate_change_pct');
    await expect(page.locator('#legend .who')).toContainText(/Talarico did better than Harris/);
  });

  test('Governor 2026 vs Senate 2026 shows the ticket-splitting difference in every county', async ({ page }) => {
    const gov = await race(page, '2026-TX-governor-gen');
    const sen = await race(page, B);
    await open(page, '');
    await page.selectOption('#year-a', '2026');
    await page.selectOption('#race-a', gov.meta.race_id);
    await expect(page.locator('#title')).toContainText('voted differently: 2026 U.S. Senate vs. 2026 Governor');
    await expectEveryUnit(page, sen.data, 'swing', (u) => fmtMetric('margin_swing', pts(sums(sen.data, [u])) - pts(sums(gov.data, [u]))));
  });

  test('Bo French vs Ken Paxton works by margin and by raw votes', async ({ page }) => {
    const rrc = await race(page, '2026-TX-railroad-commissioner-gen');
    const sen = await race(page, B);
    const french = candidate(rrc.data, /french/i).candidate_id;
    const paxton = candidate(sen.data, /paxton/i).candidate_id;
    await open(page, `?v=1&state=TX&a=${rrc.meta.race_id}&b=${B}&metric=margin_swing`);
    // By margin: each race's D - R margin in the county, and the change between them.
    await expectEveryUnit(page, sen.data, 'swing', (u) => fmtMetric('margin_swing', pts(sums(sen.data, [u])) - pts(sums(rrc.data, [u]))));
    await page.selectOption('#metric', 'candidate_change_raw');
    await page.selectOption('#cand-a', french);
    await page.selectOption('#cand-b', paxton);
    await expectEveryUnit(page, sen.data, 'candidate change', (u) => fmtMetric('candidate_change_raw', candVotes(sen.data, paxton, u) - candVotes(rrc.data, french, u)));
    // Statewide raw votes, in the totals section.
    const total = (r: Race, id: string) => r.units.reduce((s, u) => s + candVotes(r, id, u), 0);
    const [f, p] = [total(rrc.data, french), total(sen.data, paxton)];
    await expect(page.locator('#totals-verdict')).toContainText(`${fmtCount(Math.abs(f - p))} more votes`);
  });

  test('margin switches between all votes and two-party', async ({ page }) => {
    const a = await race(page, A);
    const b = await race(page, B);
    await open(page, '');
    const collin = page.locator(`#map path[data-unit="${COLLIN}"]`);
    const swing = (two: boolean) => fmtPts(pts(sums(b.data, [COLLIN]), two) - pts(sums(a.data, [COLLIN]), two));
    expect(swing(false)).not.toBe(swing(true));
    await expect(collin).toHaveAttribute('aria-label', `Collin County: swing ${swing(false)}`);
    await page.getByLabel('Two-party (D + R)').check();
    await expect(collin).toHaveAttribute('aria-label', `Collin County: swing ${swing(true)}`);
  });

  test('only the controls the chosen metric uses are shown', async ({ page }) => {
    await open(page, '');
    const [basis, which, cands] = ['#basis-group', '#which-group', '#cand-group'].map((s) => page.locator(s));
    const expected: [string, boolean, boolean, boolean][] = [
      ['margin_swing', true, false, false],
      ['margin', true, true, false],
      ['raw_margin', false, true, false],
      ['candidate_change_raw', false, false, true],
      ['turnout_change_pct', false, false, false],
    ];
    for (const [metric, ...shown] of expected) {
      await page.selectOption('#metric', metric);
      for (const [i, group] of [basis, which, cands].entries()) {
        await expect(group!, `${metric} ${i}`).toBeVisible({ visible: shown[i]! });
      }
    }
  });

  test('a midterm vs presidential map explains the turnout effect and links to the turnout view', async ({ page }) => {
    const a = await race(page, A);
    const b = await race(page, B);
    await open(page, '');
    await expect(page.locator('#notice')).toContainText('Fewer people voted in 2026, which shrinks raw vote numbers everywhere.');
    await page.click('#goto-turnout');
    await expect(page.locator('#metric')).toHaveValue('turnout_change_pct');
    await expectEveryUnit(page, b.data, 'turnout change', (u) =>
      fmtMetric('turnout_change_pct', (100 * (sums(b.data, [u]).t - sums(a.data, [u]).t)) / sums(a.data, [u]).t),
    );
    await page.selectOption('#metric', 'turnout_change_raw');
    await expect(page.locator('#subtitle')).toHaveText('Green = more people voted. Purple = fewer people voted.');
  });
});

/* ------------------------------------------------------------------ Coverage */

test.describe('Coverage', () => {
  test('every state and DC is in the State list, and opens on its races or on the reason there are none', async ({ page }) => {
    test.setTimeout(300_000);
    const m = await manifestOf(page);
    const states = [...new Set((await unitsOf(page)).map((u) => u.state_po))].sort();
    expect(states).toHaveLength(51);
    await open(page, '');
    const options = await page.$$eval('#state-pick option', (o) => o.map((x) => (x as HTMLOptionElement).value));
    expect(options.sort()).toEqual(states);
    for (const st of states) {
      await page.goto(`./?state=${st}`);
      await expect(page.locator('#state-pick')).toHaveValue(st);
      await expect(page.locator('#url-notice')).toHaveCount(m.races.some((r) => r.state_po === st) ? 1 : 0);
      await expect(page.locator('#url-notice:not([hidden])')).toHaveCount(0);
      const gaps = m.coverage.filter((c) => c.state_po === st && c.state !== 'ok');
      await expect(page.locator('#coverage li'), st).toHaveCount(gaps.length);
      for (const g of gaps) await expect(page.locator(`#coverage li[data-year="${g.year}"][data-office="${g.office}"]`), st).toContainText(g.note);
      if (m.races.some((r) => r.state_po === st)) {
        await expect(page.locator('#map path[data-unit]').first()).toBeAttached();
        if (gaps.length > 0) await expect(page.locator('#coverage')).toContainText('Not shown for');
      } else {
        await expect(page.locator('#title')).toContainText('no results');
        await expect(page.locator('#coverage li').first()).toBeVisible();
      }
    }
  });

  test('a missing year is named without opening anything', async ({ page }) => {
    await open(page, '?state=IL');
    await expect(page.locator('#coverage > p')).toContainText('2026 statewide races');
    await expect(page.locator('#coverage > p')).toBeVisible();
    await page.locator('#coverage summary').click();
    await expect(page.locator('#coverage li').first()).toBeVisible();
  });

  test('Connecticut uses planning regions, Virginia shows independent cities, Alaska shows House districts', async ({ page }) => {
    await open(page, '?state=CT');
    await expect(page.locator('#map path[data-unit]')).toHaveCount(9);
    expect([...(await mapLabels(page)).values()].filter((l) => / Planning Region: /.test(l))).toHaveLength(9);
    await open(page, '?state=VA');
    await expect(page.locator('#map path[data-unit]')).toHaveCount(133);
    expect([...(await mapLabels(page)).values()].filter((l) => / \(city\): /.test(l))).toHaveLength(38);
    await open(page, '?state=AK');
    await expect(page.locator('#map path[data-unit]')).toHaveCount(40);
    expect([...(await mapLabels(page)).values()].filter((l) => /^House District \d+: /.test(l))).toHaveLength(40);
  });

  test('the national view shows President with totals', async ({ page }) => {
    const m = await manifestOf(page);
    const units = await unitsOf(page);
    await openNational(page, '?mode=president');
    await expect(page.locator('#title')).toHaveText('How the country voted: 2024 President');
    await expect(page.locator('#map path[data-unit]')).toHaveCount(units.filter((u) => u.kind !== 'unallocated').length);
    const races = m.races.filter((r) => r.year === 2024 && r.office === 'president');
    let d = 0;
    for (const r of races) {
      const data = await get<Race>(page, r.file);
      data.candidates.forEach((c, i) => {
        if (side(c) === 'D') d += data.votes[i]!.reduce<number>((s, v) => s + (v ?? 0), 0);
      });
    }
    await expect(page.locator('#nat-d')).toHaveText(fmtCount(d));
    await expect(page.locator('#nat-coverage')).toContainText(`${races.length} of 51 states`);
    await expect(page.locator('#mosaic-label')).toBeHidden();
  });

  test('the midterm mosaic is clearly labeled and has no national total', async ({ page }) => {
    await openNational(page, '?mode=mosaic');
    await expect(page.locator('#mosaic-label')).toBeVisible();
    await expect(page.locator('#mosaic-label')).toHaveText('Mosaic: different races in different states. Not one national contest.');
    await expect(page.locator('#national-totals')).toHaveCount(0);
    await expect(page.locator('#no-data li').first()).toBeVisible();
  });
});

/* ------------------------------------------------------------------ Accuracy */

test.describe('Accuracy', () => {
  test('a view with an unofficial race says its independent total check is pending', async ({ page }) => {
    await open(page, '');
    await expect(page.locator('#source')).toContainText('2026 U.S. Senate: not yet checked against an independent statewide total (pending).');
    await expect(page.locator('#source')).not.toContainText('2024 President: not yet checked');
    await openNational(page, '?mode=mosaic');
    await expect(page.locator('#badge-note')).toContainText('still waiting for an independent total check (pending)');
  });
});

/* ------------------------------------------------------------------ Groups */

test.describe('Groups', () => {
  test('Collin + Denton is computed from summed votes, not averaged', async ({ page }) => {
    const a = await race(page, A);
    const b = await race(page, B);
    await open(page, '');
    await page.locator(`#map path[data-unit="${COLLIN}"]`).click();
    await page.locator(`#map path[data-unit="${DENTON}"]`).click();
    const [ga, gb] = [sums(a.data, [COLLIN, DENTON]), sums(b.data, [COLLIN, DENTON])];
    await expect(page.locator('#group li[data-unit]')).toHaveCount(2);
    await expect(page.locator('#group-swing')).toHaveText(fmtPts(pts(gb) - pts(ga)));
    await expect(page.locator('#group-raw')).toHaveText(fmtVotes(gb.d - gb.r - (ga.d - ga.r)));
    await expect(page.locator('#group-turnout')).toHaveText(fmtPct((100 * (gb.t - ga.t)) / ga.t));
    const average = [COLLIN, DENTON].reduce((s, u) => s + (pts(sums(b.data, [u])) - pts(sums(a.data, [u]))) / 2, 0);
    expect(fmtPts(average)).not.toBe(fmtPts(pts(gb) - pts(ga)));
  });

  test('a group with a county missing in a race says how many are included', async ({ page }) => {
    // Hawaii's Kalawao County has no row of its own in the 2024 file.
    await open(page, '?state=HI&g=15005,15003');
    await expect(page.locator('#group-missing')).toContainText('1 of 2 counties have data in both races. Missing: Kalawao.');
  });
});

/* ------------------------------------------------------------------ Sharing */

test.describe('Sharing', () => {
  test('Copy link gives a live-site link that restores races, metric, basis, candidates and group in a private window', async ({ page, context, browser, baseURL }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page, '');
    await page.selectOption('#year-a', '2026');
    await page.selectOption('#race-a', '2026-TX-governor-gen');
    await page.selectOption('#metric', 'candidate_change_pct');
    const picked = await page.locator('#cand-b option').nth(1).getAttribute('value');
    await page.selectOption('#cand-b', picked!);
    await page.locator(`#map path[data-unit="${COLLIN}"]`).click();
    await page.locator(`#map path[data-unit="${DENTON}"]`).click();
    await page.fill('#group-name', 'North suburbs');
    await page.click('#copy-link');
    await expect(page.locator('#copy-status')).toHaveText('Link copied.');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link.startsWith(`${LIVE}?`)).toBe(true);

    const view = async (p: Page) => ({
      title: await p.locator('#title').textContent(),
      a: await p.inputValue('#race-a'),
      b: await p.inputValue('#race-b'),
      metric: await p.inputValue('#metric'),
      cand: await p.inputValue('#cand-b'),
      group: await p.locator('#group').innerText(),
      collin: await p.locator(`#map path[data-unit="${COLLIN}"]`).getAttribute('aria-label'),
    });
    const before = await view(page);
    // A new context has no storage, cache or cookies, like a private window. Locally the same query opens on the
    // preview server; on the live run it is the copied link itself.
    const fresh = await browser.newContext({ baseURL });
    const other = await fresh.newPage();
    await other.goto(baseURL === LIVE ? link : `./${new URL(link).search}`);
    await expect(other.locator('#group li[data-unit]')).toHaveCount(2);
    expect(await view(other)).toEqual(before);
    await fresh.close();
  });

  test('the PNG includes title, legend, races compared, sources and status', async ({ page }) => {
    await page.addInitScript(() => {
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (b: Blob | MediaSource) => {
        if (b instanceof Blob && b.type.startsWith('image/svg')) void b.text().then((t) => ((window as unknown as { exported: string }).exported = t));
        return create(b);
      };
    });
    const a = await race(page, A);
    const b = await race(page, B);
    await open(page, '');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download-png')]);
    expect(download.suggestedFilename()).toMatch(/\.png$/);
    const text = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString((window as unknown as { exported: string }).exported, 'image/svg+xml');
      const part = (id: string) => [...svg.querySelectorAll(`#${id} text`)].map((t) => t.textContent).join(' ');
      return Object.fromEntries(['x-title', 'x-subtitle', 'x-status', 'x-legend', 'x-races', 'x-footer'].map((id) => [id, part(id)]));
    });
    expect(text['x-title']).toBe('How Texas shifted: 2026 U.S. Senate vs. 2024 President');
    expect(text['x-subtitle']).toContain('Blue = shifted toward Democrats');
    expect(text['x-status']).toContain(`UNOFFICIAL as of ${b.meta.as_of}`);
    expect(text['x-legend']).toContain('Margin swing');
    expect(text['x-legend']).toContain('Missing');
    expect(text['x-races']).toContain('From: 2024 President');
    expect(text['x-races']).toContain('To: 2026 U.S. Senate');
    for (const m of [a.meta, b.meta]) expect(text['x-footer']!.replace(/\s/g, '')).toContain(m.source_label.replace(/\s/g, ''));
    expect(text['x-footer']).toContain('Status: UNOFFICIAL');
    expect(text['x-footer']).toContain(LIVE);
  });
});

/* ------------------------------------------------------------------ Honesty and readability */

test.describe('Honesty and readability', () => {
  test('every metric says in plain words what the colors mean, and keeps the unofficial label', async ({ page }) => {
    await open(page, '');
    const metrics = await page.$$eval('#metric option', (o) => o.map((x) => (x as HTMLOptionElement).value));
    expect(metrics).toHaveLength(11);
    for (const metric of metrics) {
      await page.selectOption('#metric', metric);
      await expect(page.locator('#subtitle'), metric).toContainText(/(Blue|Green) = .+\. (Red|Purple) = .+\./);
      await expect(page.locator('#badge'), metric).toContainText('UNOFFICIAL as of');
    }
    for (const mode of ['president', 'mosaic']) {
      await openNational(page, `?mode=${mode}`);
      await expect(page.locator('#subtitle')).toHaveText('Blue = Democratic lead. Red = Republican lead.');
      await expect(page.locator('#badge')).toContainText('UNOFFICIAL as of');
    }
  });

  test('missing data is hatched and a zero change is plain gray', async ({ page }) => {
    await open(page, '?state=HI');
    await expect(page.locator('#map path[data-unit="15005"]')).toHaveAttribute('fill', 'url(#hatch)');
    await expect(page.locator('#map path[data-unit="15005"]')).toHaveAttribute('aria-label', /missing data/);
    await expect(page.locator('#legend .swatch.hatch')).toBeVisible();
    // A race against itself: every county changed by exactly zero.
    await page.selectOption('#year-b', '2024');
    await page.selectOption('#race-b', '2024-HI-president-gen');
    await expect(page.locator('#map path[data-unit="15003"]')).toHaveAttribute('fill', '#e8e8e8');
    await expect(page.locator('#map path[data-unit="15003"]')).toHaveAttribute('aria-label', /swing 0\.00 pts/);
    await expect(page.locator('#map path[data-unit="15005"]')).toHaveAttribute('fill', 'url(#hatch)');
  });
});

/* ------------------------------------------------------------------ Phase 20: mobile, accessibility, load size */

const NARROW_VIEWS = [
  '',
  '?metric=head_to_head&g=48085,48121&gname=A+rather+long+group+name+for+a+narrow+screen',
  '?state=ME',
  '?state=MO',
  '?a=2026-TX-coa15-chief-gen&b=2026-TX-cca-p9-gen&metric=candidate_change_raw&g=48085,48121',
  '?state=ND&a=2026-ND-superintendent-unexpired-gen&b=2026-ND-public-service-commission-unexpired-gen',
  '?mode=president',
  '?mode=mosaic',
];

test.describe('Mobile', () => {
  for (const width of [320, 375]) {
    test(`no page scrolls sideways at ${width} px, with the data table open`, async ({ browser, baseURL }) => {
      test.setTimeout(120_000);
      const context = await browser.newContext({ baseURL, viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
      const page = await context.newPage();
      const wide: string[] = [];
      for (const q of NARROW_VIEWS) {
        await page.goto(`./${q}`);
        if (q.includes('mode=')) await expect(page.locator('#map[data-ready]')).toBeAttached({ timeout: 20_000 });
        else await expect(page.locator('#title')).not.toBeEmpty();
        await page.evaluate(() => document.querySelectorAll('details').forEach((d) => d.setAttribute('open', '')));
        await page.waitForTimeout(100);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 0) wide.push(`${q || 'default'}: ${over}px`);
      }
      expect(wide).toEqual([]);
      await context.close();
    });
  }

  test('tapping a county shows its numbers on a phone', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.goto('./');
    await page.locator(`#map path[data-unit="${COLLIN}"]`).tap();
    await expect(page.locator('#tooltip')).toBeVisible();
    await expect(page.locator('#tooltip h3')).toHaveText('Collin County');
    await context.close();
  });
});

test.describe('Accessibility', () => {
  test('each county on a state map is reachable by name, says whether it is selected, and toggles by keyboard', async ({ page }) => {
    await open(page, '');
    const map = page.getByRole('group', { name: 'County map' });
    await expect(map.getByRole('button')).toHaveCount(254);
    const collin = map.getByRole('button', { name: /^Collin County: swing / });
    await expect(collin).toHaveAttribute('aria-pressed', 'false');
    await collin.focus();
    await page.keyboard.press('Enter');
    await expect(collin).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(collin).toHaveAttribute('aria-pressed', 'false');
  });

  test('the keyboard can skip past the county map', async ({ page }) => {
    await open(page, '');
    const skip = page.getByRole('link', { name: 'Skip past the map' });
    await skip.focus();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('#totals')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#tot-a')).toBeFocused();
  });

  test('the notice about a bad link is a status message on an element that may be one', async ({ page }) => {
    for (const query of ['?metric=nope', '?mode=president&metric=nope']) {
      await page.goto(`./${query}`);
      const notice = page.locator('#url-notice');
      await expect(notice).toContainText('metric=nope');
      await expect(notice).toHaveRole('status');
      // An <aside> may not take the status role.
      expect(await notice.evaluate((e) => e.tagName)).toBe('DIV');
    }
  });

  test('a focused county is visibly marked', async ({ page }) => {
    await open(page, '');
    await page.locator(`#map path[data-unit="${COLLIN}"]`).focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe('solid');
  });
});

test.describe('Load size', () => {
  test('the initial JavaScript is under 150 KB gzipped', async ({ page }) => {
    const scripts: Promise<Buffer>[] = [];
    page.on('response', (r) => r.request().resourceType() === 'script' && scripts.push(r.body()));
    await open(page, '');
    const bytes = (await Promise.all(scripts)).reduce((s, b) => s + gzipSync(b).length, 0);
    console.log(`initial JavaScript: ${bytes} bytes gzipped`);
    expect(scripts.length).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(150 * 1024);
  });
});
