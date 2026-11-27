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

test('the state picker lists every state with races and opens one with its own map', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(254);
  const options = await page.locator('#state-pick option').allTextContents();
  expect(options).toContain('Texas');
  expect(options).toContain('Virginia');
  expect(options).toContain('Georgia');
  expect(options).not.toContain('Utah'); // no statewide candidate contest
  expect(options).not.toContain('Missouri'); // its only race is partial
  expect(options).toHaveLength(18);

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
