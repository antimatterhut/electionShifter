// A Playwright `test` whose pages see Texas as pinned (tests/pinned.ts), for the golden browser tests. Other states
// come from the published data. tests/e2e/refresh.spec.ts checks the published Texas data.
import { test as base, type Page } from '@playwright/test';
import { pinnedMeta, pinnedRace, pinnedRows } from '../pinned.ts';

async function usePinnedTexas(page: Page): Promise<void> {
  await page.route('**/data/v1/manifest.json', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.races = [...body.races.filter((r: { state_po: string }) => r.state_po !== 'TX'), ...pinnedRows.map(pinnedMeta)].sort(
      (a: { race_id: string }, b: { race_id: string }) => (a.race_id < b.race_id ? -1 : 1),
    );
    await route.fulfill({ response, json: body });
  });
  await page.route('**/data/v1/races/*/TX/*.json', async (route) => {
    const id = /\/([^/]+)\.json$/.exec(new URL(route.request().url()).pathname)![1]!;
    await route.fulfill({ json: pinnedRace(id) });
  });
}

export const test = base.extend({
  page: async ({ page }, use) => {
    await usePinnedTexas(page);
    await use(page);
  },
});

export { expect } from '@playwright/test';
