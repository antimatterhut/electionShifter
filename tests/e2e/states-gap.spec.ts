import { expect, test, type Page } from '@playwright/test';

// Phase 16: the states filled from their own election offices.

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

const STATES: [string, string, number, string][] = [
  ['AL', 'Alabama', 67, 'governor'],
  ['CA', 'California', 58, 'governor'],
  ['DE', 'Delaware', 3, 'us-senate'],
  ['NE', 'Nebraska', 93, 'governor'],
  ['NM', 'New Mexico', 33, 'us-senate'],
  ['SD', 'South Dakota', 66, 'governor'],
  ['VT', 'Vermont', 14, 'governor'],
];

for (const [st, name, units, office] of STATES) {
  test(`Phase 16: ${name} compares 2024 President with a 2026 race, every county painted and labeled unofficial`, async ({ page }) => {
    const problems = watch(page);
    await page.goto(`./?v=1&state=${st}&a=2024-${st}-president-gen&b=2026-${st}-${office}-gen&metric=margin_swing`);
    await expect(page.locator('h1')).toContainText(name);
    await expect(page.locator('#map path[data-unit]')).toHaveCount(units);
    await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
    await expect(page.locator('#race-b')).toHaveValue(`2026-${st}-${office}-gen`);
    await expect(page.getByText('UNOFFICIAL', { exact: false }).first()).toBeVisible();
    await expect(page.locator('#url-notice')).toBeHidden();
    await expect(page.locator('#not-comparable')).toBeHidden();
    expect(problems).toEqual([]);
  });
}

test('Phase 16: a race with no Democratic candidate is "not comparable" by margin but still shows turnout', async ({ page }) => {
  await page.goto('./?v=1&state=NE&a=2024-NE-president-gen&b=2026-NE-auditor-gen&metric=margin_swing');
  await expect(page.locator('#not-comparable')).toBeVisible();
  await page.goto('./?v=1&state=NE&a=2024-NE-president-gen&b=2026-NE-auditor-gen&metric=turnout_change_pct');
  await expect(page.locator('#not-comparable')).toBeHidden();
  await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
});

test('Phase 16: a pending state still opens on its 2024 races and offers no 2026 year', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./?state=KS');
  await expect(page.locator('h1')).toContainText('Kansas');
  await expect(page.locator('#map path[data-unit]')).toHaveCount(105);
  expect((await page.locator('#year-b option').allTextContents()).map((s) => s.trim())).toEqual(['2024']);
  expect(problems).toEqual([]);
});

// Owner-approved alignment (2026-11-27): the named independent counts on the Democratic side, and the page says so.
for (const [st, units] of [['ID', 44], ['MT', 56], ['NE', 93], ['SD', 66]] as const) {
  test(`alignment: ${st} 2026 U.S. Senate is comparable by margin and discloses the choice`, async ({ page }) => {
    const problems = watch(page);
    await page.goto(`./?v=1&state=${st}&a=2024-${st}-president-gen&b=2026-${st}-us-senate-gen&metric=margin_swing`);
    await expect(page.locator('#map path[data-unit]')).toHaveCount(units);
    await expect(page.locator('#map path[data-fill="missing"]')).toHaveCount(0);
    await expect(page.locator('#not-comparable')).toBeHidden();
    await expect(page.locator('#source')).toContainText('counts on the Democratic side');
    await expect(page.locator('#source')).toContainText('not a party label from the source');
    expect(problems).toEqual([]);
  });
}
