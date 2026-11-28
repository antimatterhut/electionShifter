// The Definition of Done browser tests against the live site: `npm run test:live` (needs network; not part of npm test).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: 'dod.spec.ts',
  outputDir: 'test-results',
  reporter: 'list',
  workers: 4,
  use: { baseURL: 'https://antimatterhut.github.io/electionShifter/' },
});
