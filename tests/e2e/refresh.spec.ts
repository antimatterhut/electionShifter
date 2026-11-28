// The published data, whatever it currently is: these hold before and after a refresh or certification. The Texas
// golden browser tests see pinned data instead (tests/e2e/pinned.ts).
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { aggregateUnits } from '../../src/domain/aggregate.ts';
import { fmtPts } from '../../src/domain/format.ts';
import { marginSwing } from '../../src/domain/metrics.ts';

const json = (p: string) => JSON.parse(readFileSync(`public/data/v1/${p}`, 'utf8'));
const manifest = json('manifest.json');
const meta = (id: string) => manifest.races.find((r: any) => r.race_id === id);
const A = '2024-TX-president-gen';
const B = '2026-TX-us-senate-gen';

test('the published Texas page shows the status, numbers and "last updated" date of the published data', async ({ page }) => {
  const [a, b] = [meta(A), meta(B)];
  await page.goto(`./?v=1&state=TX&a=${A}&b=${B}&metric=margin_swing&basis=total`);
  const collin = page.locator('#map path[data-unit="48085"]');
  const swing = marginSwing(aggregateUnits(json(a.file), ['48085']).totals, aggregateUnits(json(b.file), ['48085']).totals, 'total').value!;
  await expect(collin).toHaveAttribute('aria-label', `Collin County: swing ${fmtPts(swing)}`);
  const unofficial = [a, b].filter((m) => m.status === 'unofficial');
  const asOf = unofficial.map((m) => m.as_of).sort().pop();
  await expect(page.locator('#badge')).toHaveText(unofficial.length === 0 ? 'CERTIFIED' : `UNOFFICIAL as of ${asOf}`);
  await expect(page.locator('#last-updated')).toContainText(`Data last updated: ${[a.as_of, b.as_of].sort().pop()}`);
});

test('"last updated" follows the races chosen', async ({ page }) => {
  await page.goto('./?v=1&state=TX&a=2024-TX-president-gen&b=2024-TX-us-senate-gen');
  const dates = [meta(A).as_of, meta('2024-TX-us-senate-gen').as_of].sort();
  await expect(page.locator('#last-updated')).toContainText(`Data last updated: ${dates[1]}`);
  await page.selectOption('#year-b', '2026');
  await expect(page.locator('#last-updated')).toContainText(`Data last updated: ${[meta(A).as_of, meta(B).as_of].sort()[1]}`);
});

for (const [mode, year] of [['president', 2024], ['mosaic', 2026]] as const) {
  test(`the national ${mode} view shows the newest date among the races it shows`, async ({ page }) => {
    await page.goto(`./?mode=${mode}`);
    await page.locator('#map[data-ready]').waitFor();
    const offices = mode === 'president' ? ['president'] : ['us-senate', 'governor'];
    const shown = manifest.races.filter((r: any) => r.year === year && offices.includes(r.office));
    // In the mosaic a state shows one of its two offices; the newest date over both is the newest shown here.
    const newest = shown.map((r: any) => r.as_of).sort().pop();
    await expect(page.locator('#last-updated')).toContainText(`Data last updated: ${newest}`);
  });
}
