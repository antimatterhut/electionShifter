import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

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

const FIRST_ROUND = 'first-round (first-choice) votes';

/** The 40 districts are drawn inside the map box and spread over it (a bad projection or antimeridian cut would not). */
async function expectDrawnMap(page: Page) {
  await expect(page.locator('#map path[data-unit]')).toHaveCount(40);
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
  const boxes = await page.locator('#map path[data-unit]').evaluateAll((els) =>
    els.map((e) => {
      const b = (e as SVGPathElement).getBBox();
      return { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height };
    }),
  );
  for (const b of boxes) {
    expect(b.x1 - b.x0).toBeGreaterThan(0);
    expect(b.x0).toBeGreaterThanOrEqual(0);
    expect(b.y0).toBeGreaterThanOrEqual(0);
    expect(b.x1).toBeLessThanOrEqual(801);
    expect(b.y1).toBeLessThanOrEqual(761);
  }
  expect(Math.max(...boxes.map((b) => b.x1)) - Math.min(...boxes.map((b) => b.x0))).toBeGreaterThan(700);
}

test('Phase 15: Alaska opens on 2024 President vs 2026 Senate with 40 districts and a first-round note', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=AK');
  await expect(page.locator('h1')).toContainText('Alaska');
  await expectDrawnMap(page);
  await expect(page.locator('#year-a option:checked')).toHaveText('2024');
  await expect(page.locator('#race-b option:checked')).toHaveText('U.S. Senate');
  await expect(page.locator('#badge')).toContainText('UNOFFICIAL as of 2026-11-23');
  await expect(page.locator('#source')).toContainText('2026 U.S. Senate');
  await expect(page.locator('#source')).toContainText(FIRST_ROUND);
  await expect(page.locator('#map path[data-unit="02H01"]')).toHaveAttribute('aria-label', /^House District 1: swing [+−]\d+\.\d\d pts$/);
  await expect(page.locator('#totals')).toContainText('All 40 districts counted. Votes not assigned to a district are included.');
  await expect(page.locator('#group')).toContainText('District group');
  await page.locator('#map path[data-unit="02H40"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#group li[data-unit="02H40"]')).toContainText('District 40');
  await page.locator('#table-wrap summary').click();
  await expect(page.locator('#table thead')).toContainText('District');
  await expect(page.locator('#table tbody tr')).toHaveCount(41);
  await expect(page.locator('#table')).toContainText('Not assigned to a district');
  await page.screenshot({ path: 'test-results/alaska-senate.png', fullPage: true });
  expect(problems).toEqual([]);
});

test('Phase 15: Alaska 2026 Governor renders against 2026 Senate and 2024 President with a first-round note', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?v=1&state=AK&a=2026-AK-us-senate-gen&b=2026-AK-governor-gen');
  await expectDrawnMap(page);
  await expect(page.locator('#race-b')).toHaveValue('2026-AK-governor-gen');
  await expect(page.locator('#not-comparable')).toBeHidden();
  await expect(page.locator('#badge')).toContainText('UNOFFICIAL');
  await expect(page.locator('#source')).toContainText(FIRST_ROUND);
  await expect(page.locator('#totals')).toContainText('left out because only one of the races reports them');

  await page.goto('./?v=1&state=AK&a=2024-AK-president-gen&b=2026-AK-governor-gen&metric=margin&which=B');
  await expectDrawnMap(page);
  // The district's value on the map comes from the emitted race, with all Republicans added together.
  const race = JSON.parse(readFileSync(join(process.cwd(), 'public/data/v1/races/2026/AK/2026-AK-governor-gen.json'), 'utf8')) as {
    units: string[];
    candidates: { group: string }[];
    votes: number[][];
    total_votes: number[];
  };
  const i = race.units.indexOf('02H01');
  const g = (x: string) => race.candidates.reduce((s, c, k) => s + (c.group === x ? race.votes[k]![i]! : 0), 0);
  const margin = ((g('D') - g('R')) / race.total_votes[i]!) * 100;
  const text = Math.abs(margin).toFixed(2).replace('.', '\\.');
  await expect(page.locator('#map path[data-unit="02H01"]')).toHaveAttribute('aria-label', new RegExp(`${margin > 0 ? '\\+' : '−'}${text}`));

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  await (await download).saveAs('test-results/alaska-export.png');
  expect(problems).toEqual([]);
});
