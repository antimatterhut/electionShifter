# v1 audit (Phase 20)

Audited 2026-11-27 against https://antimatterhut.github.io/electionShifter/ and `DEFINITION_OF_DONE.md`.

## Verdict

**v1 does not meet the whole Definition of Done.** Of its 26 items, 24 are met, 1 is partly met and 1 is not met.
Four of the met items (V1, A3, S3, E3) only pass because of fixes made during this audit.

| Not met in full | Verdict |
|---|---|
| [Certified races pass against an independent official total](#a2) | **Not met** |
| [GitHub Actions passing proves county sums match statewide totals](#a1) | **Partly met**: 290 of 362 races; 72 have no statewide total to check against |

Also read [Met, with limits](#limits-on-met-items): several items are met as worded while the data behind them has gaps.
In particular, **13 states have no 2026 result and the national President totals leave out two states.**

## How it was checked

| Method | What it is |
|---|---|
| `npm run test:live` | `tests/e2e/dod.spec.ts` run in headless Chromium against the live site. Each test uses a new browser context (no storage, cache or cookies) and fails on any script error, console error or HTTP 4xx/5xx. Expected numbers are recomputed in the test from the served data files with its own arithmetic |
| `npm test` | The same browser tests against the local build, plus type check, byte-for-byte data rebuild, unit and data tests. Runs in GitHub Actions on every push |
| axe-core 4.14.1 | Automated accessibility rules, run from outside the project (not a project dependency) on 10 views at 1280 and 375 px |
| By eye | Screenshots and downloaded PNGs of the live site before the fixes and of the local build after them |

The first live run, before any fix: **20 tests passed and 8 failed**. The failures are in [What was fixed](#what-was-fixed).

After the fixes (commit `da34fde`, deployed): **all 29 passed on the live site**
(`npm run test:live -- --workers=1`, 2026-11-27).

## Definition of Done, item by item

Test names below are in `tests/e2e/dod.spec.ts` unless a file is named.

### Comparisons

| # | Item | Verdict | Evidence |
|---|---|---|---|
| C1 | Any two statewide races from 2024/2026 in any state with available data can be compared | Met | "every race of every state loads on both sides": all 362 races chosen through the pickers as race A and as race B, each drawing a map or saying why not. `tests/data/dod.test.ts`: all 4,024 ordered pairs × 11 metrics give at least one value or a "Not comparable" message |
| C2 | Margin swing, raw margin shift, candidate change (raw and %) maps work | Met | All 254 Texas counties compared with independently computed values, for each of the four metrics |
| C3 | Texas 2026 Senate vs 2024 President shows every county | Met | It is the default view; 254 counties drawn and colored, none hatched |
| C4 | Harris vs Talarico shows raw and % change per county | Met | They are the default candidates; every county checked (C2); the Collin tooltip shows both figures |
| C5 | Governor 2026 vs Senate 2026 works as a ticket-splitting view | Met | Every county's margin difference checked |
| C6 | Bo French vs Ken Paxton works by margin and raw votes | Met | Margin: each county's difference between the two races' D−R margins. Raw votes: French → Paxton per county, and the statewide difference in the totals section. Both are Republicans, so the hypothetical head-to-head view correctly says it is not comparable |
| C7 | Margin switches between total-vote and two-party | Met | Collin swing checked in both bases; they differ |
| C8 | A turnout view exists, and a midterm vs presidential map explains the turnout effect | Met | The default view shows the turnout notice; its button opens the turnout view; every county's turnout change checked |

### Coverage

| # | Item | Verdict | Evidence |
|---|---|---|---|
| V1 | Every state and DC appears; any missing race says why | Met **after fixes** | "every state and DC is in the State list": 51 entries; each state page lists every coverage gap with its written reason. A line under every state page says which kinds of race are not collected at all. Before: Maine was absent and `?state=ME` showed Texas; state pages gave no reason for anything missing |
| V2 | Connecticut planning regions, Virginia independent cities, Alaska House districts | Met | 9 units named "… Planning Region"; 133 units of which 38 "(city)"; 40 "House District N" |
| V3 | National view shows President, and a clearly labeled midterm mosaic | Met | President: every mapped unit, Democratic total equal to the sum of the served files, "49 of 51 states". Mosaic: label visible, no national total anywhere on the page |

### Accuracy

<a id="a1"></a>
**A1. GitHub Actions passing proves county sums match statewide totals within the documented tolerances: partly met.**

`npm test` rebuilds every race from the raw files and fails on a violation, so a passing run does prove it **for the
290 races that have a statewide total**:

| Races | Check | Strength |
|---|---|---|
| 221 (all of 2026) | Tier 1 | Same source as the county values, so it cannot catch a source that is wrong throughout. For MA, MT, NH, ND and WY the statewide row is in the same file or sheet. Alaska's totals were typed by hand from the state's summary report. Alabama compares an earlier count with the later county files; in 9 of its races a line differs by more than 0.10% (largest 0.36%) and passes because it is under 50 votes |
| 69 (certified 2024) | Tier 2 | See A2 |
| **72 (unofficial 2024)** | **none** | Tier 1 `na` and Tier 2 `pending`: nothing compares their county sums with a statewide total |

The 72 are listed in `docs/unofficial-races.md` (Tier 1 `na`): 54 statewide offices from the MEDSL precinct files,
7 Texas down-ballot offices, 6 President and 5 U.S. Senate races. Meeting this item needs a statewide total for each.

<a id="a2"></a>
**A2. Certified races pass against an independent official total: not met.**

All 69 certified races pass Tier 2, but **none is checked against a state's own certification document.** Every row of
`data/reference/statewide_totals.csv` (636) comes from MEDSL's statewide files, an academic publication.

- 66 races compare MEDSL county or town files with the MEDSL statewide file: the same publisher, so neither
  independent nor official.
- 3 races (2024 Alaska President, Texas President and Texas Senate) take county values from a state agency and compare
  them with MEDSL: independent, but the total is not the official one.

The green CERTIFIED badge rests on this basis, and the page does not show the basis (showing it needs a new manifest
field, a §3.6 schema change). To meet the item, enter each state's canvassed totals as described in
`docs/REFRESH.md`, or decide that the MEDSL basis is acceptable and change the item's wording (D-098, owner decision).
No data or status was changed in this audit.

| # | Item | Verdict | Evidence |
|---|---|---|---|
| A3 | Any race still unofficial is listed, and shows `pending` for independent validation | Met **after fixes** | `docs/unofficial-races.md` (generated; a test compares it with the manifest) lists all 293, each Tier 2 `pending`. A state page says "not yet checked against an independent statewide total (pending)" for such a race; the national view counts them. Before: `pending` appeared only in the data files, and there was no single list. The PNG says UNOFFICIAL but does not say "pending" |

### Groups

| # | Item | Verdict | Evidence |
|---|---|---|---|
| G1 | Collin + Denton is computed from summed votes | Met | Live: swing, raw shift and turnout change equal the values computed from the summed county votes in the served files (today +22.43 pts, +205,151, −11.69%) and not the average of the two county swings. `tests/unit/aggregate.test.ts` requires +22.43 and not 22.37 |
| G2 | A group with missing data says how many units are included | Met | Hawaii: "1 of 2 counties have data in both races. Missing: Kalawao." |

### Sharing

| # | Item | Verdict | Evidence |
|---|---|---|---|
| S1 | Copy link gives a live-site URL | Met | The button was clicked and the clipboard read back; the link starts with the live address |
| S2 | That link in a private window restores races, metric and group | Met | Opened in a new browser context: title, races, metric, candidate, group, group name and county value equal. A Playwright context stands in for a private window; a manual private window was not used |
| S3 | PNG includes title, legend, races compared, data source and status | Met **after fixes** | The exported drawing's text was captured and checked for each part; `tests/e2e/export.spec.ts` checks the 3200×2000 pixels. `tests/data/export-layout.test.ts` lays out every pair of races. Before: that test reported 378 layout faults across the pairs it draws (long titles ran into the map and legend); a long "From" line was also seen printed over "To" in a live PNG |

### Honesty and readability

| # | Item | Verdict | Evidence |
|---|---|---|---|
| H1 | Unofficial data is clearly labeled in the app and in PNGs | Met | The badge stays on all 11 metrics and both national modes; the PNG badge and status line say UNOFFICIAL with the date |
| H2 | Each map says in plain English what the colors mean | Met | Every metric's subtitle states both colors; so do both national modes |
| H3 | Missing data looks different from a zero change | Met | Hawaii: Kalawao is hatched and announced as missing; with a race against itself the other counties are plain gray at 0.00 pts |

### Engineering

| # | Item | Verdict | Evidence |
|---|---|---|---|
| E1 | All code is committed and pushed to `main` | Met | `git status` shows only `data/inbox/`, the owner's downloads, left untracked by the owner's decision; copies are in `data/raw/medsl-countypres/` |
| E2 | `npm test` passes in GitHub Actions on the latest commit, and that commit is deployed | Met | Actions run 46111753727 for `da34fde`, the last commit that changed code or data: success. Afterwards the live manifest, unit list and a checked race file were byte-identical to the committed ones, and the live page loaded the same script and style files as a local build of that commit. Later commits change documents only |
| E3 | README explains setup, run, test, deploy and data refresh | Met **after fixes** | Setup and test steps were followed in a fresh Windows clone of `da34fde`: install worked, and `npm test` got past the type check and the data comparison into the unit and data tests. **That run was stopped there because the machine ran low on memory, and was not repeated**, so a complete run in a fresh Windows clone has not been seen. GitHub Actions does complete it from a clean checkout on Linux, and it passes in the working copy on Windows. `npm run dev` and the data refresh steps were not tried again in this audit. Before: no browser-install step, an outdated status section, and `npm test` failed on a fresh Windows checkout |
| E4 | PROGRESS.md shows all phases complete, or names anything unmet | Met | `PROGRESS.md`, Phase 20 summary, names the two items above and links here |

## Limits on met items

- **2026 is incomplete.** No 2026 race is certified. 13 states have no 2026 result: IL, KS, ME, MI, MS, NJ, NV, NY, TN
  and WI are waiting for a source; OK has statewide totals only; MO's one race fails its check; UT had no statewide
  candidate race. Reasons are on each state page and in `docs/coverage-2026.md`.
- **2024 is incomplete.** Not shown: President in ME and MO; U.S. Senate in ME, MS and VA; 13 other statewide offices
  (AZ, IN, MO, ND, OR). Statewide court races are collected only for Texas, and education boards not at all. An office
  whose title the 2024 search did not know about would be absent without a state-specific reason.
- **National President totals are not the national result**: Maine and Missouri are missing and 6 of the 49 shown are
  unofficial. The page says what is left out. The mosaic shows no data in 17 states with the Senate-first rule.
- **The reasons for 2024 gaps are the pipeline's own messages** (for example "Tier 2 … FAILED: got …, expected …"):
  accurate, but technical.
- **States with a single race** (IL, KS, MS, MO) open on that race against itself, which is an all-gray map.
- **Head-to-head opens as "Not comparable"** when both default candidates are Democrats, until a Republican is picked.
- Refreshing or certifying a state other than Texas still needs a developer first (`docs/REFRESH.md`).

## Phase 20 checks outside the Definition of Done

### Mobile layout (Chromium with a phone-sized viewport and touch; no physical device)

- **Fixed:** at 320 px pages scrolled sideways by up to 114 px, and at 375 px by 58 px on long race names. Eight views,
  with every collapsible section open, now have no sideways scroll at either width.
- Tapping a county shows its numbers. A tap also adds the county to the group (existing behavior).
- **Not fixed:** the national map is about 290–345 px wide on a phone; counties are too small to tap accurately and
  there is no zoom. Alaska's city districts are too small to see on any screen; there is no inset.

### Accessibility

- axe-core before: one minor rule on the link-error notice. After the fixes, on the live site: no violations on any of the 10 views at either width.
- **Fixed:** the state map was marked as a single image, which can hide its counties from screen readers; it is now a
  group of toggle buttons that say whether they are selected. Added "Skip past the map" (a state map is one tab stop
  per county, up to 254). Controls the chosen metric does not use were visible; they are hidden again.
- Present and tested: visible focus on a county, a name on every unit, tooltip on keyboard focus, sortable data table,
  one tab stop with arrow keys on the national map.
- **Not checked:** any real screen reader, color-vision simulation, high-contrast mode, zoom above 100%.

### Load size

Initial JavaScript on the live site: 36,390 bytes gzipped by the test’s own measure (36,458 bytes as transferred), limit 150 KB (tested). This is script only; a state page also
loads the manifest, unit list, geometry and two race files.

### Browsers

Chromium only. Firefox and Safari were not tested.

## What was fixed

Each had a test that failed before the fix.

| Problem found | Test |
|---|---|
| Maine absent from the State list; `?state=ME` showed Texas | "every state and DC is in the State list" |
| State pages never said why results were missing | same, and "a missing year is named without opening anything"; `tests/unit/coverage-gaps.test.ts` |
| Oklahoma's published reason was addressed to the project ("architect to assign it") | `tests/data/dod.test.ts` |
| `pending` independent validation not shown; no list of unofficial races | "a view with an unofficial race says…"; `tests/data/dod.test.ts` |
| PNG text collisions | `tests/data/export-layout.test.ts` |
| Race and candidate selectors shown for metrics that ignore them | "only the controls the chosen metric uses are shown" |
| Sideways scrolling on narrow screens | "no page scrolls sideways at 320 / 375 px" |
| State map hidden behind an image role; no way past its tab stops | the two accessibility tests |
| Link-error notice on an element that may not be a status | "the notice about a bad link is a status message…" |
| `npm test` failed on a fresh Windows clone (generated docs checked out with CRLF) | `tests/data/dod.test.ts`, "keeps LF line endings" |

Two older browser tests changed because the fixes changed what they assumed: the State-list test required Maine to be
absent (50 entries; now present, 51), and the table-sorting test's "County" button selector also matched the county
buttons, so it is now limited to the table.
