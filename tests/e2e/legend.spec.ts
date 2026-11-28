import type { Page } from '@playwright/test';
import { expect, test } from './pinned.ts';

const RAW_METRICS = ['raw_shift', 'shift_from_margin', 'shift_from_turnout', 'raw_margin', 'candidate_change_raw', 'turnout_change_raw'];
/** Desktop, small laptop, and the two common phone widths (360px is the narrowest checked). */
const WIDTHS = [1280, 820, 390, 360];
/** Smallest clear space between neighboring tick labels, in CSS pixels. */
const GAP = 2;

/** Pairs of tick labels that touch or overlap, and labels that leave the legend box. */
async function tickProblems(page: Page): Promise<string[]> {
  return page.locator('#legend .gradient').evaluate((el, gap) => {
    const box = el.closest('#legend-wrap')!.getBoundingClientRect();
    const ticks = [...el.querySelectorAll('.tick')]
      .map((t) => ({ text: t.textContent!, r: t.getBoundingClientRect() }))
      .filter((t) => t.r.width > 0);
    const out: string[] = [];
    ticks.forEach((t, i) => {
      for (const other of ticks.slice(i + 1)) {
        const apartX = other.r.left - t.r.right >= gap || t.r.left - other.r.right >= gap;
        const apartY = other.r.top >= t.r.bottom - 1 || t.r.top >= other.r.bottom - 1;
        if (!apartX && !apartY) out.push(`${t.text} | ${other.text}`);
      }
      if (t.r.left < box.left || t.r.right > box.right) out.push(`${t.text} leaves the legend`);
    });
    // The zero label is what the others are read against.
    if (!ticks.some((t) => t.text === '0')) out.push('no zero label');
    return out;
  }, GAP);
}

for (const width of WIDTHS) {
  test(`raw-vote legend labels do not collide in a state view, ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map path[data-unit]')).toHaveCount(254);
    const found: string[] = [];
    for (const metric of RAW_METRICS) {
      await page.selectOption('#metric', metric);
      await expect(page.locator('#legend .gradient')).toBeVisible();
      found.push(...(await tickProblems(page)).map((p) => `${metric}: ${p}`));
    }
    expect(found).toEqual([]);
  });

  test(`raw-vote legend labels do not collide in the national view, ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./?mode=president');
    await page.locator('#map[data-ready]').waitFor();
    await page.selectOption('#metric', 'raw_margin');
    await expect(page.locator('#legend .gradient')).toBeVisible();
    expect(await tickProblems(page)).toEqual([]);
  });
}
