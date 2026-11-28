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

test('the state picker lists every state and DC and opens one with its own map', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(254);
  const options = await page.locator('#state-pick option').allTextContents();
  expect(options).toContain('Texas');
  expect(options).toContain('Virginia');
  expect(options).toContain('Georgia');
  // Phase 12 added 2024 President and Senate, so Utah (2024 only) and Missouri (2024 Senate) now have races.
  expect(options).toContain('Utah');
  expect(options).toContain('Missouri');
  // Phase 14 added Connecticut and Rhode Island, Phase 15 Alaska. Maine has no race; since Phase 20 it is listed too,
  // and opens on the reasons (DEFINITION_OF_DONE.md: every state and DC appears).
  expect(options).toContain('Connecticut');
  expect(options).toContain('Rhode Island');
  expect(options).toContain('Alaska');
  expect(options).toContain('Maine');
  expect(options).toHaveLength(51);

  await page.locator('#state-pick').selectOption('GA');
  await expect(page.locator('h1')).toContainText('Georgia');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(159);
  await expect(page.getByText('UNOFFICIAL', { exact: false }).first()).toBeVisible();
  expect(page.url()).toContain('state=GA');
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Virginia has 133 units and its independent cities are separate from same-named counties', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=VA');
  await expect(page.locator('h1')).toContainText('Virginia');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(133);
  await expect(page.locator('#map path[data-unit="51600"]')).toHaveAttribute('aria-label', /^Fairfax \(city\):/);
  await expect(page.locator('#map path[data-unit="51059"]')).toHaveAttribute('aria-label', /^Fairfax County:/);
  await expect(page.locator('#map path[data-unit="51760"]')).toHaveAttribute('aria-label', /^Richmond \(city\):/);
  expect(problems).toEqual([]);
});

test('Louisiana shows parishes, with all 64 on the map', async ({ page }) => {
  await page.goto('./?state=LA');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(64);
  await expect(page.locator('#map path[data-unit="22059"]')).toHaveAttribute('aria-label', /^LaSalle Parish:/);
});

test('an unknown state in the link falls back to Texas with a notice', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=ZZ');
  await expect(page.locator('h1')).toContainText('Texas');
  await expect(page.locator('#url-notice')).toContainText('state=ZZ');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(254);
  expect(problems).toEqual([]);
});

test('a shared link for another state restores its races and a group of its units', async ({ page }) => {
  await page.goto('./?v=1&state=OH&a=2026-OH-governor-gen&b=2026-OH-us-senate-special-gen&metric=margin_swing&g=39049,39035');
  await expect(page.locator('h1')).toContainText('Ohio');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(88);
  await expect(page.locator('#race-a')).toHaveValue('2026-OH-governor-gen');
  await expect(page.locator('#group li[data-unit]')).toHaveCount(2);
  await expect(page.locator('#share-link')).toHaveValue(/^https:\/\/antimatterhut\.github\.io\/electionShifter\/\?.*state=OH/);
});

test('Phase 12: a state opens on 2024 President vs its 2026 Senate race and every county is painted', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=GA');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(159);
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
  await expect(page.locator('#year-a option:checked')).toHaveText('2024');
  await expect(page.locator('#race-a option:checked')).toHaveText('President');
  await expect(page.locator('#year-b option:checked')).toHaveText('2026');
  await expect(page.locator('#race-b option:checked')).toHaveText('U.S. Senate');
  expect(problems).toEqual([]);
});

test('Phase 12: Hawaii leaves Kalawao blank (hatched), not zero, and the other four counties are painted', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=HI');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(5);
  await expect(page.locator('#map path[data-unit="15005"]')).toHaveAttribute('data-fill', 'missing');
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('Phase 12: Nebraska offers both 2024 Senate races', async ({ page }) => {
  await page.goto('./?state=NE');
  // Wait for the page to render before reading the pickers; reading them straight after goto raced the render.
  await expect(page.locator('#map path[data-unit]')).toHaveCount(93);
  const labels = (await page.locator('#race-a option').allTextContents()).map((l) => l.trim());
  expect(labels).toContain('U.S. Senate (special)');
  expect(labels).toContain('U.S. Senate');
  expect(labels).toContain('President');
});

test('Phase 14: Connecticut opens on 2026 Governor vs 2024 President, with all 9 planning regions painted', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=CT');
  await expect(page.locator('h1')).toContainText('Connecticut');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(9);
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
  await expect(page.locator('#year-a option:checked')).toHaveText('2024');
  await expect(page.locator('#race-a option:checked')).toHaveText('President');
  await expect(page.locator('#year-b option:checked')).toHaveText('2026');
  await expect(page.locator('#race-b option:checked')).toHaveText('Governor');
  await expect(page.locator('#map path[data-unit="09110"]')).toHaveAttribute('aria-label', /^Capitol Planning Region:/);
  await expect(page.getByText('UNOFFICIAL', { exact: false }).first()).toBeVisible();
  await expect(page.locator('#not-comparable')).toBeHidden();
  expect(problems).toEqual([]);
});

test('Phase 14: Rhode Island has 5 counties on the map and the federal-precinct ballots in the data table', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=RI');
  await expect(page.locator('h1')).toContainText('Rhode Island');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(5);
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
  await expect(page.locator('#map path[data-unit="44007"]')).toHaveAttribute('aria-label', /^Providence County:/);
  await page.locator('#table-wrap summary').click();
  await expect(page.locator('#table')).toContainText('Not assigned to a county');
  expect(problems).toEqual([]);
});
