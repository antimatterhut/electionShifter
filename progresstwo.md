# progresstwo: Georgia swing-map series (plan: `plantwo.md`)

## Approval
2026-11-29: the owner replied **"Approved, D1: certified"**. So:
- D1: 2026 comes from the Georgia Secretary of State's certified results, not the Nov. 6 feed.
- D1b to D10: the defaults in `plantwo.md`.
- Stop after the Phase 3 sample images for the owner to approve the look.

## Log

### 2026-11-29 23:15: Phase 1, task 1 (ignore rule and environment name)
- Changed: `.gitignore` now ignores `output/` (D5); `.env.example` names `CENSUS_API_KEY` (D3); `plantwo.md` status
  line; this file; pointer in `PROGRESS.md` (D4).
- Checked: `git check-ignore` matches `output/x.png` and `.env`. `.env` has a non-empty `CENSUS_API_KEY` (value not
  printed; not yet tried against the Census API).
- Next: task 3 (`.xls` formula results), needed before the 2012 federal spreadsheet can be read in task 2.

### 2026-11-29 23:16: Phase 1, task 3 (formula cells in old Excel files)
- Changed: `readXls` can return the result Excel stored with a formula cell, only when called with
  `{ formulaResults: true }`. Without it formulas are still refused, so no other source changes behavior and the
  existing "refuses a formula" test is untouched. `pipeline/lib/xls.ts`, test fixtures and 2 new tests.
- Checked: both new tests failed first ("holds a formula"), then `state-sources.test.ts` passed 23 of 23.
- Next: task 2.

### 2026-11-29 23:21: Phase 1, tasks 2 and 4 (downloads and readers)
- Changed: fetchers `pipeline/fetch/{census-extra,fec,ga-sos,acs}.ts`, readers
  `pipeline/sources/{fec,ga-sos,omb,acs}.ts`, five `series:fetch:*` scripts, README, tests
  `tests/unit/series-sources.test.ts` and `tests/data/series-raw.test.ts`. Task 4: `medsl-countypres` is reused
  unchanged.
- New snapshots, all dated 2026-11-30 (UTC; the evening of Nov. 29 here), 25.8 MB in total: `census-cb-500k`,
  `omb-delineation-2023`, `fec-federal-elections`, `ga-sos` (161 pages, stored gzip-compressed), `census-acs`.
- Checked (97 tests in five files, including raw integrity):
  - Federal totals parse for 2008, 2012, 2016, 2020 and 2024; in each file the states add to the national row.
  - Georgia: 159 county pages and both statewide pages, all marked official; county names equal the 159 in
    `units.csv`; **county sums equal the statewide figure for every candidate in all 11 statewide 2026 contests**
    (the basis for the "certified" label, D1b). U.S. Senate: 2,469,059 and 1,713,673 of 4,182,732.
  - ACS: 159 counties in all three tables. OMB: 29 Atlanta counties. 500k file: the same 159 counties.
  - The Census key value was found in no tracked or new file, including inside the compressed pages.
- Problems and fixes: (1) Gwinnett's page adds Spanish translations to some contest names; the reader drops the part
  after "/ " (the county-sum test failed on it first). (2) The 2020 federal table writes "ME*" and "NE*" (failing
  test first). (3) A variable named "sheets" matched a candidate surname in the no-names test; renamed.
- Note: for 2024 the federal total (5,250,905) is 858 above the Georgia service's contest total (5,250,047); the
  federal figure includes write-ins. D and R are identical. For Phase 2's vote-total report.
- Next: full `npm test`, commit, push, check the deploy; then Phase 2.

### 2026-11-29 23:25: Phase 1 verified
- Problems found by the first two full runs, both fixed: (4) parsing the 2020 federal workbook took longer than the
  5-second test limit under load, because every sheet was parsed; the reader can now skip sheets (2,149 ms to
  97 ms; no limit was raised; 1 new test). (5) A code comment contained a candidate surname; reworded.
- Checked: full `npm test` passed: verify OK (web app data byte-identical), 550 vitest, 127 Playwright. The browser
  tests draw other states' maps, which is this phase's other-state check. No existing assertion was changed.
- Open: nothing in Phase 1.
- Next: commit, push, check the deploy; then Phase 2, task 1 (series configuration).

### 2026-11-29 23:20: Phase 1 deployed
- Commit b3fe9d5; Actions run 46373815046 concluded success; the live URL returned 200 and the live manifest is
  byte-identical to the committed one.

### 2026-11-29 23:33: Phase 2, tasks 1 to 4 (configuration, loader, math, tables)
- Changed: `data/series/GA/series.json`; `pipeline/series/{config,load,check,compute,tables,cli}.ts`;
  `src/domain/series.ts`; `npm run series:check`; README; tests `tests/unit/series-math.test.ts` and
  `tests/data/series-ga.test.ts`. `compute.ts` and `cli.ts` are two files the plan did not name. The county-file row
  parser in `medsl-county.ts` is now exported. No schema change, no change to the web app.
- Regions: `msa29` is read from the OMB file (code 12060); `arc11` is the list on
  https://atlantaregional.org/about-arc/ (read 2026-11-29); rings 3, 5 and 21.
- Checked:
  - Six elections, each the same 159 counties, no nulls; D, R and all votes equal an independent recount from the raw
    files for every county and year (including 2020's summed vote modes).
  - Statewide, county sums minus official (D / R / all votes): 2008 +14 / -15 / +792; 2012 0 / 0 / 0;
    2016 0 / 0 / -21; 2020 **+874** / -17 / -1,478; 2024 0 / 0 / -858; 2026 0 / 0 / 0. All D and R lines are within
    max(50, 0.05%); all votes is reported only. Official totals: Federal Election Commission 2008 to 2024, Georgia
    Secretary of State 2026.
  - National two-party margin, county file / federal: 2008 +7.36 / +7.38; 2012 +4.02 / +3.93 (the county file is
    0.10 points more Democratic that year); 2016 +2.22 / +2.23; 2020 +4.53 / +4.54; 2024 -1.50 / -1.50. National
    trend uses the county file, as the plan says.
  - Hand-computed Gwinnett, Washington (flipped twice) and Taliaferro; group sum 9.46 against an average of 15.73;
    regions add to the state exactly and shares to 100%; two table builds byte-identical; 18 counties changed winner,
    9 more than once; 121 counties swung Republican 2012 to 2024.
- Status: all six elections labeled certified. 2008 to 2024 rest on the federal totals check; the dates recorded are
  the Federal Election Commission's publication dates (July 2009, July 2013, December 2017, October 2022,
  January 16, 2025), not state certification dates. 2026 requires counties to equal the statewide figures exactly.
- Problem and fix: county pages write the party as "Rep"/"Dem" or "REP"/"DEM", and some leave it blank. The reader now
  takes it from the name when blank (failing test first). The statewide sums were already correct, because lines are
  joined by candidate.
- Next: full `npm test`, commit, push, check the deploy; then Phase 3.

### 2026-11-29 23:35: Phase 2 verified
- Full `npm test` passed: verify OK, 618 vitest, 127 Playwright (the browser tests are this phase's other-state check).
  No existing assertion was changed.
