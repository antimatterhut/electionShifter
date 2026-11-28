import { expect, test, type Page } from '@playwright/test';

// Phase 17: the second group of states filled from their own election offices.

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

/** State, name, map shapes, shapes left blank, a 2026 race with a Democrat and a Republican. */
const STATES: [string, string, number, number, string][] = [
  ['DC', 'District of Columbia', 1, 0, 'attorney-general'],
  ['HI', 'Hawaii', 5, 1, 'governor'],
  ['KY', 'Kentucky', 120, 0, 'us-senate'],
  ['MA', 'Massachusetts', 14, 0, 'governor'],
  ['MT', 'Montana', 56, 0, 'us-senate'],
  ['ND', 'North Dakota', 53, 0, 'attorney-general'],
  ['NH', 'New Hampshire', 10, 0, 'governor'],
  ['OR', 'Oregon', 36, 0, 'governor'],
  ['WV', 'West Virginia', 55, 0, 'us-senate'],
  ['WY', 'Wyoming', 23, 0, 'governor'],
];

for (const [st, name, units, blank, office] of STATES) {
  test(`Phase 17: ${name} compares 2024 President with a 2026 race, painted and labeled unofficial`, async ({ page }) => {
    const problems = watch(page);
    await page.goto(`./?v=1&state=${st}&a=2024-${st}-president-gen&b=2026-${st}-${office}-gen&metric=margin_swing`);
    await expect(page.locator('h1')).toContainText(name);
    await expect(page.locator('#map path[data-unit]')).toHaveCount(units);
    await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(blank);
    await expect(page.locator('#race-b')).toHaveValue(`2026-${st}-${office}-gen`);
    await expect(page.getByText('UNOFFICIAL', { exact: false }).first()).toBeVisible();
    await expect(page.locator('#url-notice')).toBeHidden();
    await expect(page.locator('#not-comparable')).toBeHidden();
    expect(problems).toEqual([]);
  });
}

test('Phase 17: a pending state still opens on its 2024 races and offers no 2026 year', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=IL');
  await expect(page.locator('h1')).toContainText('Illinois');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(102);
  expect((await page.locator('#year-b option').allTextContents()).map((s) => s.trim())).toEqual(['2024']);
  expect(problems).toEqual([]);
});
