# Progress

Last updated: 2026-11-27 by Phase 11 session

## Phase checklist
Legend: [ ] todo, [~] in progress, [x] done

- [x] 1. Repository and deploy
- [x] 2. Metrics library
- [x] 3. Texas geometry and unit registry
- [x] 4. Texas data pipeline
- [x] 5. First live map (end-to-end slice)
- [x] 6. All metrics and explanation
- [x] 7. All Texas statewide races and race picker
- [x] 8. County groups
- [x] 9. Shareable URLs
- [x] 10. PNG export
- [x] 11. 2026 full-county states
- [ ] 12. 2024 President and Senate everywhere
- [ ] 13. 2024 Governor and other statewide offices
- [ ] 14. Connecticut and New England rollups
- [ ] 15. Alaska
- [ ] 16. 2026 gap states, group 1
- [ ] 17. 2026 gap states, group 2
- [ ] 18. National view
- [ ] 19. Refresh and certification workflow
- [ ] 20. v1 audit

## Next steps
Start Phase 12 (2024 President and Senate everywhere) in a new session using KICKOFF_PROMPTS.md. It needs the owner action first (see Waiting on the owner).

## Last session summary
- Phase 11 done: 2026 statewide candidate races for the county-reporting states. New raw snapshot `data/raw/pushbuild-2026/2026-11-27` holds 20 state files (Texas plus the 19 Phase 11 states) at the same pinned upstream commit as Texas (56b4b49, results as of 2026-11-06); `tx.csv` is byte-identical to the 2026-11-09 one, so Texas outputs did not change. Geometry: TopoJSON for every state and DC except Alaska (50 files, all under 400 KB). 98 new rows in `race_map.csv`; 418 explicit alias rows; `excluded_rows.csv`, `coverage_notes.csv`; generated `docs/coverage-2026.md`. Result: 124 races in the manifest = 27 Texas (unchanged) + 97 new 2026 races in 17 states; the 98th new mapping (MO) is partial and not emitted. Every emitted 2026 race passes Tier 1 and has all of its state's units.
- Matrix (docs/coverage-2026.md): ok: AR AZ CO FL GA IA ID IN LA MD MN NC OH PA SC TX VA WA (18); partial: MO (its only statewide candidate race fails Tier 1: Kansas City's separate election board reports 96,991 votes that cannot be assigned to Jackson/Clay/Platte counties without an estimate; those rows are in `excluded_rows.csv`), plus KS MI NJ WI (feed has a few counties only); UT pending (no statewide candidate contest; only amendments and retention questions); statewide_only: AL CA DE NE NM OK SD VT; pending for the rest (AK CT RI later phases, others not in the feed).
- Virginia has 133 units (95 counties + 38 independent cities); Fairfax, Richmond and Roanoke city and county are separate units with separate results (tested).
- UI: State picker in the header (page reload to `?state=XX`, own default pair from `defaultPair` in `src/domain/races.ts`); names: "Acadia Parish" in Louisiana, "Fairfax (city)" for independent cities (`src/domain/states.ts`).
- Pipeline changes: `isWriteIn` now also matches a candidate name containing "write-in" (AZ "Unofficial Write-in", ID "Uncertified write-ins"); blank county rows are skipped; trailing spaces in feed names are trimmed by existing code.
- Tests: 185 vitest (new `tests/data/states-2026.test.ts` 16 tests, `tests/unit/states.test.ts` 7) and 42 Playwright (new `tests/e2e/states.spec.ts` 5) via full `npm test`. The Tier 1 recheck in `states-2026.test.ts` recomputes sums from the raw CSV without the pipeline. Existing Texas tests were scoped to `state_po === 'TX'` (their assertions are unchanged); `no-names.test.ts` got two bare-word exemptions (WHITE, WASHINGTON: a CSS color and a state name colliding with candidate surnames; full names are still checked).
- Not done / uncertain: (1) Tier 2 (independent totals) does not exist for any 2026 race; all are unofficial and `pending`. Tier 1 compares the feed with itself and cannot catch a feed that is wrong everywhere. (2) States are only verified by sums, not against official sites. (3) AZ Corporation Commissioner is vote-for-two, so its vote totals are not voters (note in method_note). (4) Races are mapped by contest-name rules I reviewed by eye; contested/uncontested status is not checked (an unopposed race shows "Not comparable" for margin metrics). (5) States with one race (LA, PA, VA) open with that race against itself (margin swing zero everywhere) because there is nothing else to compare until Phase 12. (6) Mobile layout of the new State picker not checked. (7) OH's Senate race is named "Unexpired Term" in the feed so it is `us-senate` seat `special`; Florida's Senate contest is not labeled special in the feed so I did not label it so.
- Deploy result (Phase 11): Actions run for 324f433 concluded success; live URL with ?state=VA returns 200, the VA TopoJSON returns 200, and the live manifest lists 124 races.
- Judgment calls: Kansas City excluded rather than allocated (no guessing); partial race = not emitted (per plan); retention questions and ballot measures not mapped; GA Public Service Commission seats, MN/NC/OH/WA court seats included as races; coverage `office` for emitted races is now the race-id remainder (e.g. `us-senate`, `supreme-court-seat-1`) so it is unique per race.
- Phase 10 done: `src/ui/export.ts` (pure `buildExportSvg`, `wrap`, `exportFileName`; browser `renderPng`, `mountExport`, `mapMarkup`) plus a "Download PNG" button. `legend.ts` now has a pure `legendModel` shared by the on-page legend and the export (behavior unchanged). SVG is 1600x1000 with no external styles; canvas at 2x gives a 3200x2000 PNG. Contains title, color note, status badge (UNOFFICIAL as of date / CERTIFIED), map, legend (bins or gradient, direction, who-is-green text, Missing), races compared, sources with status and as-of dates, status line and full share link. Blocked (not comparable) views show the message instead of a legend.
- Tests: 161 vitest (9 new in `tests/unit/export.test.ts`: content, no external refs, certified badge, escaping, bins, gradient, blocked, wrap, filename) and 37 Playwright (2 new in `tests/e2e/export.spec.ts`: real download, filename, PNG IHDR 3200x2000, pixel sampling of map/legend/header/badge/footer, map colors match the on-page fills, empty region stays blank) via full `npm test`. I also viewed one exported PNG by eye; layout is clean.
- Not tested: text content inside the PNG is proven on the SVG string, not by OCR of the PNG; browsers other than Chromium; very long group-laden URLs (wrapped at 190 chars, not visually checked); long titles wrap to two lines (not visually checked). Export always includes the head-to-head matchup only via the legend, not the matchup panel. Group-selected counties keep their black outline in the PNG.
- Deploy result (Phase 10): Actions run for 4dee8fa concluded success; live URL returns 200.
- Judgment calls: "short URL" is the full live share link (the project has no shortener). Legend text refactor touched Phase 5-6 code.
- Phase 9 done: `src/domain/urlState.ts` (pure parse/serialize/shareUrl), `src/ui/share.ts` (Copy link button + readonly link box, replaceState), wired in `app.ts`; group panel takes restored ids/name and reports name edits. Tests: 148 vitest (5 new: round-trip over all metrics x basis x which, defaults, invalid values, garbage, live-site link) and 33 Playwright (3 new in `share.spec.ts`: full URL restores view and group and reopens in a new browser context from the copied link, replaceState adds no history entries, invalid params show a notice without page errors) via full `npm test`.
- Judgment calls: added a `which` param (not in the §Phase 9 list) so margin / raw margin restore exactly. `mode` is parsed, validated and carried through but unused until Phase 18. Candidate ids are checked against the race files after load. The URL is rewritten on every view or group change.
- Uncertain: the Copy button's clipboard write is not covered by a test (headless permissions); the link box content is. "New context" was tested with a fresh Playwright context against the local preview, not the deployed site.
- Deploy result (Phase 9): Actions run for 5933fd0 concluded success; live URL (with query) returns 200.

- Owner follow-up after Phase 9 (UI readability): (1) candidate-change legend now names the candidates ("Green counties: X did better than Y; Purple: worse") using names from race data; (2) new "Total votes" section (`src/domain/totals.ts`, `src/ui/totals.ts`) with per-candidate votes and share for both races over counties present in both, plus a head-to-head line for two chosen candidates ("X has N more votes: a to b"); its selectors share state with the metric panel's candidate selectors. Fixed a bug found on the way: the controls kept a stale copy of the spec, so changing the metric reset a candidate chosen elsewhere. Tests: 149 vitest, 34 Playwright. Outside the numbered phases; architect may want to fold into Phase 10 (PNG should include the legend text).

- Owner follow-up 2: (1) new metric `head_to_head` ("Hypothetical head-to-head"): the chosen candidate from race A vs the chosen candidate from race B, per county, as (D-side - R-side)/(D+R) points; red/blue; needs one D-side and one R-side candidate, otherwise "Not comparable". Totals panel now leads with a hypothetical table (votes, share of the two candidates' combined votes, counties won, winner and margin). This adds an 11th metric beyond MASTER_PLAN §5; architect to confirm. Shares are of the two candidates' combined votes and do not adjust for turnout differences between years. (2) Legend moved onto the map (lower-left overlay, static below the map under 40rem wide); long explanation folded into "About this scale". Tests: 152 vitest, 35 Playwright. Deploy confirmed for d795791 (success, live 200). Not checked: mobile layout of the overlay.

- Owner follow-up 3: head-to-head view now has a matchup panel beside the map (`src/ui/matchup.ts`): candidates with their colors, statewide shares and exact votes, a split bar, and the county under the pointer (hover, focus or tap) with exact votes for both candidates. The hover text in this mode shows only the two candidates' votes, shares and lead (no D vs R race table). The hypothetical table in the Total votes section was removed as redundant. Panel is hidden for other metrics and stacks under the map below 50rem. Tests: 152 vitest, 35 Playwright (the head-to-head e2e now checks the county's exact votes in the panel and hover against the data files).

- Owner follow-up 4: the color scale no longer overlays the map; it now sits at the top of the side column beside the map (above the matchup panel), and the side column is always shown. Stacks under the map below 50rem. Supersedes the on-map overlay from follow-up 2.

### Previous session (Phase 8)
- Done: Phase 8. `src/ui/groups.ts`: pure `summarizeGroup` (sums votes over counties usable in both races via `commonUnits`/`aggregateUnits`, then applies the metric functions) and `disclosure`, plus the panel (list with Remove, optional name, Clear, chosen metric, margin swing, raw shift, turnout %, D/R/total per race). Click or Enter/Space on a county toggles it; selected counties get a black outline (`data-selected`). Missing counties are listed and disclosed as "N of M counties have data in both races"; a margin metric on a pair with no D-R contest shows the not-comparable message in the panel. The panel follows metric, basis, candidate and race-pair changes. The selection persists when the race pair changes.
- Tests: 141 vitest (4 new in `tests/unit/groups.test.ts`: Collin + Denton +22.43 / +205,151 / −11.69%, equality with `aggregateUnits` + metrics, partial-missing disclosure, all-missing) and 30 Playwright e2e (3 new in `tests/e2e/groups.spec.ts`) pass via full `npm test`.
- Not done: nothing in Phase 8 scope. Group is not in the URL (Phase 9).
- Mocked or stubbed: the real default pair gives Collin + Denton different numbers than the §4 worked example, so the e2e test mocks the two race files' Collin and Denton rows with the §4 inputs to check +22.43, +205,151 and −11.69% in the UI. The partial-missing e2e mocks Denton as null in race B.
- Judgment calls: (1) A county missing in either race is excluded from both sides of the group so the comparison is like-for-like. (2) Selection uses click on the map; the existing click-to-pin tooltip still also fires. (3) Group state is not reset when the race pair changes.
- Uncertain: not yet checked at narrow mobile widths; the panel sits below the legend.
- Follow-up (owner request, after Phase 8): raw-vote metrics (raw shift, shift from margin/turnout, raw margin, candidate change votes, turnout change votes) now use a continuous symmetric-log color ramp (`rawScale`, `continuousColor`, `gradientLegend` in `src/domain/scales.ts`; gradient legend in `src/ui/legend.ts`) instead of 8 fixed bins, because fixed bins lumped the largest counties (7 counties from +30k to +98k shared one color). `rawEdges` is removed; its tests were replaced by tests of the new behavior (continuous scale, distinct shades for the 7 largest counties and small ones, symmetry, neutral zero, darkest at max, legend gradient). Percent and point metrics keep the fixed §5 bins. This deviates from §5's "7-step ramp per side" wording for raw scales; architect to confirm. Scale is symmetric, so when changes are mostly one-signed half the legend is unused.
- Deploy result (Phase 8): Actions run for dcd078c concluded success (full npm test incl. Playwright ran in CI); live URL returns 200.

## Waiting on the owner
- Phase 12 prerequisite: download `countypres_2000-2024.tab` and the md file from doi:10.7910/DVN/VOQCHQ into `data/inbox/`.
- Download MEDSL county presidential file (Phase 12).

## Known issues
- First deploy (6545b76) failed: github-pages environment only allowed a different branch. Fixed by owner in Settings → Environments.
- Actions warnings: Node 20 action deprecation (checkout/setup-node/upload-pages-artifact run on Node 24 anyway); ubuntu-latest migrates to Ubuntu 26 from 2026-10-19. Not blocking.

## Blocked / needs architect
- Oklahoma: the feed has `ok.csv` with statewide totals only, and Oklahoma is not in the Phase 16 or 17 scope lists in MASTER_PLAN.md. Marked `statewide_only` in the coverage matrix; please assign it to a phase.
- Missouri: Kansas City reports separately from Jackson, Clay and Platte counties. A county map of Missouri needs an allocation decision or a different source (state canvass by jurisdiction). Currently `partial`, not emitted.
- Single-race states open a race against itself; the architect may want a different default once 2024 data arrives (Phase 12).
