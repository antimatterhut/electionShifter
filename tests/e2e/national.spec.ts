import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Phase 18: the national view (President and Mosaic modes).

const LABEL = 'Mosaic: different races in different states. Not one national contest.';
const V1 = 'public/data/v1';
const json = (p: string) => JSON.parse(readFileSync(`${V1}/${p}`, 'utf8'));
const manifest = json('manifest.json');
const raceFile = (id: string) => json(manifest.races.find((r: any) => r.race_id === id).file);
const MAPPED = json('units.json').filter((u: any) => u.geo_key !== '').length;
const fmt = (n: number) => n.toLocaleString('en-US');

function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`);
  });
  return problems;
}

async function open(page: Page, query: string) {
  await page.goto(query);
  await page.locator('#map[data-ready]').waitFor();
}

const unit = (page: Page, id: string) => page.locator(`#map path[data-unit="${id}"]`);

/** Focus shows the tooltip without depending on where a tiny county sits under the pointer. */
async function tooltipFor(page: Page, id: string) {
  await unit(page, id).focus();
  return page.locator('#tooltip');
}

for (const mode of ['president', 'mosaic']) {
  test(`performance: ${mode} mode renders in under 3 seconds`, async ({ page }) => {
    await open(page, `?mode=${mode}`);
    // Browser time from navigation start until two frames after the results are in, so the colored map is on screen.
    const painted = await page.evaluate(
      () => new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now())))),
    );
    // Guard against timing an empty or unfinished map.
    expect(await page.locator('#map path[data-fill^="#"]').count()).toBeGreaterThan(1900);
    console.log(`${mode}: painted ${Math.round(painted)} ms after navigation`);
    expect(painted).toBeLessThan(3000);
  });
}

test('performance: switching modes repaints in under 3 seconds', async ({ page }) => {
  await open(page, '?mode=president');
  const started = Date.now();
  await page.getByLabel('Midterm mosaic').check();
  await expect(page.locator('#title')).toContainText('mosaic');
  await page.locator('#map[data-ready]').waitFor();
  expect(Date.now() - started).toBeLessThan(3000);
});

test('President mode: reached from a state page; every unit drawn, insets, state labels and national totals', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./');
  await page.getByRole('link', { name: 'President' }).click();
  await page.locator('#map[data-ready]').waitFor();
  await expect(page.locator('#title')).toHaveText('How the country voted: 2024 President');
  await expect(page.locator('#badge')).toContainText('UNOFFICIAL as of');
  await expect(page.locator('#mosaic-label')).toBeHidden();
  await expect(page.locator('#map path[data-unit]')).toHaveCount(MAPPED);
  expect(await page.$$eval('#map path[data-unit]', (ps) => ps.filter((p) => !p.getAttribute('d')).length)).toBe(0);
  await expect(page.locator('#map rect.inset')).toHaveCount(2);
  await expect(page.locator('#map [data-label]')).toHaveCount(51);
  // Labels are states only: two capital letters each.
  for (const t of await page.locator('#map .state-labels text').allTextContents()) expect(t).toMatch(/^[A-Z]{2}$/);

  // The insets sit at the lower left, apart from each other.
  const box = async (s: string) => (await page.locator(`#map rect.inset[data-inset="${s}"]`).boundingBox())!;
  const [ak, hi, map] = [await box('AK'), await box('HI'), (await page.locator('#map').boundingBox())!];
  expect(ak.x + ak.width / 2).toBeLessThan(map.x + map.width / 3);
  expect(ak.y + ak.height / 2).toBeGreaterThan(map.y + map.height / 2);
  expect(hi.x + hi.width / 2).toBeGreaterThan(ak.x + ak.width / 2);

  let d = 0;
  let r = 0;
  let t = 0;
  let n = 0;
  for (const m of manifest.races.filter((x: any) => x.year === 2024 && x.office === 'president')) {
    const f = raceFile(m.race_id);
    n++;
    f.units.forEach((_: string, i: number) => {
      const group = (g: string) => f.candidates.map((c: any, k: number) => ((c.aligned ?? c.group) === g ? k : -1)).filter((k: number) => k >= 0);
      const need = [...group('D'), ...group('R')];
      if (f.total_votes[i] === null || need.some((k) => f.votes[k][i] === null)) return;
      d += group('D').reduce((s: number, k: number) => s + f.votes[k][i], 0);
      r += group('R').reduce((s: number, k: number) => s + f.votes[k][i], 0);
      t += f.total_votes[i];
    });
  }
  await expect(page.locator('#nat-d')).toHaveText(fmt(d));
  await expect(page.locator('#nat-r')).toHaveText(fmt(r));
  await expect(page.locator('#nat-t')).toHaveText(fmt(t));
  // The totals say what they leave out.
  await expect(page.locator('#nat-coverage')).toContainText(`${n} of 51 states`);
  await expect(page.locator('#nat-coverage')).toContainText('Not included: Maine, Missouri');

  // A state without a result is blank and says why.
  await expect(unit(page, '23005')).toHaveAttribute('data-fill', 'missing');
  await expect(page.locator('#no-data li[data-state="ME"]')).toContainText('No 2024 President result');
  await expect(await tooltipFor(page, '29095')).toContainText('No 2024 President result for Missouri');

  const tip = await tooltipFor(page, '48085');
  await expect(tip).toContainText('Collin County');
  await expect(tip).toContainText('2024 President');
  await expect(tip).toContainText('222,115');
  await expect(tip).toContainText('279,534');
  await expect(tip).toContainText('−11.09 pts');
  // −11.09 is in the "−15 to −10" bin, the same color the legend shows for it.
  const swatch = await page.locator('#legend li', { hasText: '−15 to −10' }).locator('.swatch').evaluate((e) => getComputedStyle(e).backgroundColor);
  const fill = await unit(page, '48085').evaluate((e) => getComputedStyle(e).fill);
  expect(fill).toBe(swatch);
  expect(problems).toEqual([]);
});

test('Mosaic mode: labeled, no national aggregate, and each state names its race, with both toggle states', async ({ page }) => {
  const problems = watch(page);
  const requested: string[] = [];
  page.on('request', (q) => requested.push(q.url()));
  await open(page, '?mode=mosaic');
  await expect(page.locator('#mosaic-label')).toBeVisible();
  await expect(page.locator('#mosaic-label')).toHaveText(LABEL);
  await expect(page.locator('#badge')).toContainText('UNOFFICIAL as of');
  // Only the chosen races are loaded: one file per state with data, all from the midterm year.
  const files = requested.filter((u) => u.includes('/races/'));
  expect(files.length).toBeGreaterThan(20);
  expect(files.every((u) => u.includes('/races/2026/'))).toBe(true);
  expect(new Set(files.map((u) => u.split('/').at(-2))).size).toBe(files.length);

  const noAggregate = async () => {
    await expect(page.locator('#national-totals')).toHaveCount(0);
    await expect(page.locator('[id^="nat-"]')).toHaveCount(0);
    // No national heading, and no vote label followed by a number (the metric's definition sentence is fine).
    await expect(page.locator('#app')).not.toContainText(/National totals|(Democratic|Republican|All) votes\s*\d/);
  };
  await noAggregate();

  // Ohio has a special Senate race and a Governor race.
  await expect(await tooltipFor(page, '39049')).toContainText('2026 U.S. Senate (special)');
  // Arizona has no 2026 Senate race on the site, so it falls back to Governor.
  await expect(await tooltipFor(page, '04013')).toContainText('2026 Governor');
  // A state with neither says why.
  await expect(await tooltipFor(page, '49035')).toContainText('No 2026 U.S. Senate or Governor race for Utah');
  await expect(await tooltipFor(page, '36061')).toContainText('Pending');
  await expect(unit(page, '49035')).toHaveAttribute('data-fill', 'missing');
  await expect(page.locator('#race-lines')).toContainText(/Governor \(\d+\): .*AZ/);

  await page.getByLabel('Governor first').check();
  await page.locator('#map[data-ready]').waitFor();
  await expect(await tooltipFor(page, '39049')).toContainText('2026 Governor');
  await expect(await tooltipFor(page, '51059')).toContainText('2026 U.S. Senate');
  await expect(page.locator('#mosaic-label')).toHaveText(LABEL);
  await noAggregate();
  await page.selectOption('#metric', 'raw_margin');
  await expect(page.locator('#legend .gradient')).toBeVisible();
  await noAggregate();

  // Switching to President shows totals and drops the label; switching back removes the totals.
  await page.getByLabel('President').check();
  await page.locator('#map[data-ready]').waitFor();
  await expect(page.locator('#national-totals')).toBeVisible();
  await expect(page.locator('#mosaic-label')).toBeHidden();
  await page.getByLabel('Midterm mosaic').check();
  await page.locator('#map[data-ready]').waitFor();
  await noAggregate();
  expect(problems).toEqual([]);
});

test('Mosaic: aligned and first-round races are disclosed on the page', async ({ page }) => {
  await open(page, '?mode=mosaic');
  await expect(page.locator('#note-list')).toContainText('Site owner’s choice for margin views');
  await expect(page.locator('#note-list')).toContainText('first-round');
  await expect(await tooltipFor(page, '31055')).toContainText('Site owner’s choice');
});

test('a national link restores mode, preference, metric and basis in a new context', async ({ page, browser }) => {
  await open(page, '?mode=mosaic');
  const before = await page.evaluate(() => history.length);
  await page.getByLabel('Governor first').check();
  await page.getByLabel('Two-party (D + R)').check();
  await page.locator('#map[data-ready]').waitFor();
  const link = await page.locator('#share-link').inputValue();
  expect(link).toBe('https://antimatterhut.github.io/electionShifter/?v=1&mode=mosaic&metric=margin&basis=two_party&prefer=governor');
  await expect.poll(() => page.url()).toContain('prefer=governor');
  expect(await page.evaluate(() => history.length)).toBe(before);
  const fills = () => page.$$eval('#map path[data-unit]', (ps) => ps.map((p) => p.getAttribute('fill')).join());
  const first = await fills();

  const ctx = await browser.newContext({ baseURL: new URL('./', page.url()).href });
  const p2 = await ctx.newPage();
  await open(p2, link.slice(link.indexOf('?')));
  await expect(p2.getByLabel('Midterm mosaic')).toBeChecked();
  await expect(p2.getByLabel('Governor first')).toBeChecked();
  await expect(p2.getByLabel('Two-party (D + R)')).toBeChecked();
  await expect(p2.locator('#title')).toHaveText((await page.locator('#title').textContent())!);
  expect(await p2.$$eval('#map path[data-unit]', (ps) => ps.map((p) => p.getAttribute('fill')).join())).toBe(first);
  await open(p2, '?v=1&mode=president&metric=raw_margin&basis=total');
  await expect(p2.getByLabel('President')).toBeChecked();
  await expect(p2.locator('#metric')).toHaveValue('raw_margin');
  await ctx.close();
});

test('invalid national link values show a notice; an unknown mode stays a state view', async ({ page }) => {
  const problems = watch(page);
  await open(page, '?v=1&mode=mosaic&metric=bogus&basis=zz&prefer=house&g=48085');
  await expect(page.locator('#url-notice')).toContainText('metric=bogus');
  await expect(page.locator('#url-notice')).toContainText('prefer=house');
  await expect(page.locator('#metric')).toHaveValue('margin');
  await page.goto('?mode=bogus');
  await expect(page.locator('#url-notice')).toContainText('mode=bogus');
  await expect(page.locator('h1')).toContainText('Texas');
  expect(problems).toEqual([]);
});

test('the map is one tab stop, arrow keys move between counties and the state picker opens a state', async ({ page }) => {
  await open(page, '?mode=president');
  await expect(page.locator('#map path[tabindex="0"]')).toHaveCount(1);
  await page.locator('#map path[tabindex="0"]').focus();
  await expect(page.locator('#tooltip h3')).toBeVisible();
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-unit'));
  const start = (await focused())!;
  await page.keyboard.press('ArrowRight');
  expect(await focused()).not.toBe(start);
  await page.keyboard.press('PageDown');
  expect((await focused())!.slice(0, 2)).not.toBe(start.slice(0, 2));
  await expect(page.locator('#map path[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#tooltip')).toBeHidden();
  // Clicking selects no group in the national view.
  await unit(page, '48085').click({ force: true });
  await expect(page.locator('#map path[data-selected]')).toHaveCount(0);
  await page.selectOption('#state-pick', 'OH');
  await expect(page.locator('h1')).toContainText('Ohio');
});

test('the data table lists every unit when opened', async ({ page }) => {
  await open(page, '?mode=president');
  await expect(page.locator('#table tbody tr')).toHaveCount(0);
  await page.locator('#table-wrap summary').click();
  // Mapped units plus the "not assigned" rows that the Alaska and Rhode Island races report.
  await expect(page.locator('#table tbody tr')).toHaveCount(MAPPED + 2);
  await expect(page.locator('#table tr[data-unit="48085"]')).toContainText('Collin, TX');
  await expect(page.locator('#table tr[data-unit="48085"]')).toContainText('−11.09 pts');
});

test('a race file that fails to load is named, left blank and left out of the totals', async ({ page }) => {
  await page.route('**/2024-TX-president-gen.json', (route) => route.fulfill({ status: 404, body: '' }));
  await open(page, '?mode=president');
  await expect(page.locator('#load-error')).toContainText('Could not load results for Texas');
  await expect(unit(page, '48085')).toHaveAttribute('data-fill', 'missing');
  await expect(page.locator('#nat-coverage')).toContainText('Not included: Maine, Missouri, Texas');
  await expect(unit(page, '39049')).toHaveAttribute('data-fill', /^#/);
});

for (const mode of ['president', 'mosaic']) {
  test(`Download PNG in ${mode} mode draws the header, label, map, legend and footer`, async ({ page }) => {
    await open(page, `?mode=${mode}`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download-png')]);
    expect(download.suggestedFilename()).toBe(
      mode === 'president' ? 'electionshifter-national-president-2024-margin.png' : 'electionshifter-national-mosaic-2026-senate-first-margin.png',
    );
    const buf = readFileSync(await download.path());
    expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(buf.readUInt32BE(16)).toBe(3200);
    const height = buf.readUInt32BE(20);
    expect(height).toBeGreaterThanOrEqual(2000);
    const stats = await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      // Regions in SVG units, drawn at 2x.
      const region = (x: number, y: number, w: number, h: number) => {
        const d = ctx.getImageData(x * 2, y * 2, w * 2, h * 2).data;
        let non = 0;
        let banner = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i]! < 245 || d[i + 1]! < 245 || d[i + 2]! < 245) non++;
          if (d[i] === 255 && d[i + 1] === 246 && d[i + 2] === 224) banner++;
        }
        return { frac: non / (d.length / 4), banner: banner / (d.length / 4) };
      };
      return {
        map: region(30, 150, 830, 519).frac,
        legend: region(880, 150, 680, 250).frac,
        badge: region(1100, 24, 460, 40).frac,
        banner: region(40, 108, 780, 34).banner,
        footer: region(40, bmp.height / 2 - 120, 1520, 110).frac,
      };
    }, buf.toString('base64'));
    expect(stats.map).toBeGreaterThan(0.25);
    expect(stats.legend).toBeGreaterThan(0.02);
    expect(stats.badge).toBeGreaterThan(0.3);
    expect(stats.footer).toBeGreaterThan(0.02);
    if (mode === 'mosaic') expect(stats.banner).toBeGreaterThan(0.4);
    else expect(stats.banner).toBe(0);
    await expect(page.locator('#export-status')).toContainText('Downloaded');
  });
}
