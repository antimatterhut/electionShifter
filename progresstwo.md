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
