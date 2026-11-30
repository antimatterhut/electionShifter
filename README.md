# electionShifter

Static web tool that compares two statewide races on a county map and shows the shift between them.
Live: https://antimatterhut.github.io/electionShifter/

See `MASTER_PLAN.md` for the plan, `CLAUDE.md` for working rules, `PROGRESS.md` for status and
`docs/V1_AUDIT.md` for what v1 does and does not meet.

## Setup
Requires Git and Node 26 (see `.nvmrc`). Windows and Linux.

```
git clone https://github.com/antimatterhut/electionShifter.git
cd electionShifter
npm ci
npx playwright install chromium
```

The last line downloads the browser the tests use. On a fresh Linux machine use
`npx playwright install --with-deps chromium`. The app needs no secrets and no `.env` file.

## Run
- `npm run dev`, then open the address it prints (the app is under `/electionShifter/`).
- `npm run build` then `npx vite preview` serves the production build from `dist/`.

## Test
`npm test` runs, in order, and stops at the first failure:
1. the type check;
2. `node pipeline/cli.ts verify`, which rebuilds all generated data from raw into a temp dir and byte-compares it
   with the committed files (Tier 1 and Tier 2 validation run as part of the rebuild);
3. the unit and data tests (the data tests take about two minutes);
4. the production build;
5. the browser tests (Playwright, Chromium, against `vite preview` at `/electionShifter/`). They include the checks of
   `DEFINITION_OF_DONE.md` (`tests/e2e/dod.spec.ts`), mobile widths, accessibility, the 150 KB limit on initial
   JavaScript and a limit of 3 seconds for each national mode to paint. Screenshots go to `test-results/`
   (git-ignored).

`npm run test:live` runs `tests/e2e/dod.spec.ts` against the live site (needs a network connection; a few minutes).
Run it after a deploy that changes the app or the data. It is not part of `npm test`.

## Deploy
Push to `main`. GitHub Actions runs `npm test` and publishes `dist/` to GitHub Pages
(Settings → Pages → Source must be "GitHub Actions"). A failing test blocks the deploy. Check the result:

```
curl -s "https://api.github.com/repos/antimatterhut/electionShifter/actions/runs?branch=main&per_page=1"
```

## States and missing results
Every state and DC is in the State list. A state page names what it does not show, with the reason (from the
manifest's `coverage`, written by the pipeline and `data/overrides/coverage_notes.csv`); a state with no race at all
shows only those reasons. `docs/unofficial-races.md` (generated) lists every unofficial race and its checks.

## National view
Open it from the "National view" links under the State picker, or with `?mode=president` or `?mode=mosaic`.
- **President:** every county (Alaska: state House district) in the latest presidential race, with national vote
  totals. The totals name the states they leave out because this site has no result for them.
- **Midterm mosaic:** each state shows one race of the latest midterm year: U.S. Senate (a regular seat before a
  special one), else Governor, else no data. A toggle tries Governor first. It is always labeled
  "Mosaic: different races in different states. Not one national contest." and has no national total.
- Metrics are margin (all votes or two-party) and raw vote margin. Alaska and Hawaii are insets. County groups are
  only in state views. On the keyboard the map is one tab stop: arrow keys move between counties, Page Up and Page
  Down between states.
- States without data are hatched, and the tooltip and the list under the map say why.
- Code: `src/domain/mosaic.ts` (selection and totals), `src/ui/national.ts`, `src/ui/nationalmap.ts`. Geometry:
  `public/data/v1/geo/national.topo.json`, built by `npm run data:build`.

## Shareable links
The address bar tracks the view with `history.replaceState`. Params: `v=1, a, b` (race ids), `metric`, `basis`, `which` (A/B, for single-race metrics), `state`, `ca`, `cb` (candidate ids), `g` (comma-separated county ids), `gname`, `mode`. A valid `mode` (`president` or `mosaic`) opens the national view, whose link carries only `v`, `mode`, `metric` (`margin` or `raw_margin`), `basis` and, in the mosaic, `prefer` (`senate` or `governor`). Invalid values fall back to defaults and show a notice. "Copy link" always produces a `https://antimatterhut.github.io/electionShifter/?...` URL.

## PNG export
The "Download PNG" button builds a 1600x1000 SVG (title, map, legend, both races, sources, status badge, full share link), draws it to a 2x canvas and downloads a 3200x2000 PNG named from the races and metric. Code: `src/ui/export.ts`. Unofficial races always show the UNOFFICIAL badge and status line. Works in Chromium; other browsers untested.

The national PNG is 3200 wide and at least 2000 tall: it grows so that every state's source is written out. It
carries the mosaic label, the list of races shown, the notes for owner-chosen party alignment and first-round counts,
and in President mode the national totals.

## Data refresh
**Refreshing results and certifying races is described in [docs/REFRESH.md](docs/REFRESH.md).** In short:
- `npm run data:refresh -- --source pushbuild-2026 --state TX` adds a new raw snapshot, rebuilds, prints the vote
  differences and records them in `docs/CHANGELOG-DATA.md`. If the new data does not build, nothing changes.
- A race is certified only with `certified_source` and `certified_date` in `data/overrides/race_map.csv`, a
  qualifying total in `data/reference/statewide_totals.csv` and a passing Tier 2 check. The build enforces this.
- Texas golden tests are bound to the pinned snapshot (`tests/pinned.ts`, `tests/fixtures/pinned/`), so they do not
  move with a refresh.
- Each page shows "Data last updated" under the sources: the newest as-of date of the races on screen.

### Data inputs

Geometry (Phase 3):
- `npm run data:fetch:census` downloads the Census county file into a new dated snapshot under
  `data/raw/census-cb/` with SOURCE.json hashes. It refuses to overwrite an existing snapshot.
- `npm run data:build` regenerates `data/crosswalk/units.csv`, `public/data/v1/units.json` and
  `public/data/v1/geo/states/<ST>.topo.json` (county geometry for every state and DC; Alaska's is its 40 House
  districts, see Phase 15 below) from the latest verified snapshots. Output is deterministic.

Texas results (Phase 4). Each fetch writes a new dated snapshot with SOURCE.json hashes and refuses to
overwrite an existing one. Arguments after `--` are `YYYY-MM-DD [upstream sha]`:
- `npm run data:fetch:pushbuild`: 2026 feed, pinned to an upstream commit (default is the commit that
  produced the golden values; the SHA is recorded in SOURCE.json). It fetches Texas and the 19 other
  county-reporting states in `PUSHBUILD_STATES` (`pipeline/fetch/pushbuild.ts`); pass a comma-separated
  list as the third argument after `--` to fetch fewer. The build always reads the latest snapshot, so a
  new snapshot must contain every state's file.
- `npm run data:fetch:tlc`: Texas Capitol Data Portal 2024 VTD files (President = id 1, Senate = id 2).
- `npm run data:fetch:medsl`: MEDSL 2024-elections-official, pinned to a commit: President and Senate state totals (the independent Tier 2 reference) and the Senate county file (race data).
- `npm run data:reference` regenerates the MEDSL rows of `data/reference/statewide_totals.csv` (2024 President and Senate) from the MEDSL snapshot. Hand-entered rows are kept.
- `npm run data:build` rebuilds units, geometry, race files and `manifest.json` under `public/data/v1/`.
  Never hand-edit those files. An unmatched county label fails the build: add a row to
  `data/crosswalk/aliases.csv`. Contest-to-race mapping, status and as-of date live in
  `data/overrides/race_map.csv`.
- `npm run data:verify` is the byte-compare check that `npm test` runs.

Phase 11 (2026 county-reporting states) added these inputs, all under `data/`:
- `overrides/race_map.csv`: one row per statewide candidate contest to emit. Ballot measures, retention
  questions, U.S. House, legislature and local contests are not mapped.
- `crosswalk/aliases.csv`: explicit label-to-unit rows (the feed writes `Apache County`, `ALEXANDRIA CITY`).
- `overrides/excluded_rows.csv`: feed rows that are not county data (Missouri's separate Kansas City board).
- `overrides/coverage_notes.csv`: the state-level coverage status for states without emitted races.
- A feed race whose county rows do not reproduce the feed's own statewide row (Tier 1), or that lacks a
  county, is marked `partial` in the manifest's `coverage` and is not emitted.
- `docs/coverage-2026.md` is generated by `npm run data:build` (never edit it): per-state status and every
  emitted race with its validation result.

Phase 12 (2024 President and Senate in every state with valid geography):
- The MEDSL county presidential file cannot be scripted (the Dataverse API asks for a guestbook response).
  Download `countypres_2000-2024.tab` and the codebook `.md` from https://doi.org/10.7910/DVN/VOQCHQ in a
  browser into `data/inbox/` (not committed), then run `npm run data:ingest:medsl-county -- YYYY-MM-DD`. That
  copies them into `data/raw/medsl-countypres/<date>/` with a SOURCE.json marked `method: manual`.
- `npm run data:fetch:tonmcg` stores the tonmcg county file (pinned commit) for the cross-check only.
- `pipeline/sources/medsl-county.ts` and `medsl-senate.ts` read those files. Mode rule: use the TOTAL rows
  for a county and candidate if there are any, otherwise sum every mode; never filter on TOTAL alone. A blank
  cell is null, and is read as 0 only when the county's other candidates already add up to the county's own
  `totalvotes` (reported as "derived zeros").
- `overrides/unit_gaps.csv`: units that have no row in a source because the source reports them inside
  another unit (Kalawao County, Hawaii). They stay blank (hatched), never 0.
- A MEDSL race that fails completeness or Tier 2 (county rows that cannot be assigned, or county and state
  files that disagree beyond tolerance) is `partial` in the manifest's coverage and is not emitted.
- `docs/crosscheck-2024.md` is generated by `npm run data:build`: Tier 2 for every MEDSL race, MEDSL against
  tonmcg for President, MEDSL against the Texas Legislative Council for Texas, and the geography left out.

Phase 13 (2024 Governor and other statewide offices, MEDSL precinct files):
- `npm run data:fetch:medsl-precinct -- YYYY-MM-DD` downloads `individual_states/<st>24.zip` for every state except
  Texas (about 120 MB, pinned to the same MEDSL commit as Phase 12) and stores, per state, only the rows of the
  statewide executive and regulatory offices in `pipeline/sources/medsl-precinct.ts` (`STATEWIDE_OFFICES`), with
  every original column, as `<st>.csv.gz` in `data/raw/medsl-2024-precinct/<date>/`. SOURCE.json notes hold the
  sha256 of each upstream zip. Judges, retention questions, ballot measures, boards and legislators are not stored.
- `npm run data:map:medsl-precinct` rewrites the `medsl-2024-precinct` rows of `data/overrides/race_map.csv` from the
  latest snapshot (all other rows are untouched). Then run `npm run data:build`.
- Precinct rows are summed to counties with the mode rule applied per precinct (TOTAL if the precinct has it, else
  all modes). A suppressed (`*`) or blank precinct value makes that candidate's county value null, never 0.
- A race with any null county, a candidate with no rows in a county, or rows that belong to no county (Kansas City,
  Missouri) is `partial` in the manifest's coverage and is not emitted. None of these races has an independent
  statewide total, so all are `unofficial`.
- `docs/coverage-2024-statewide.md` is generated by `npm run data:build`: per state, offices on the map, offices not
  emitted with the reason, and which 2024 Governor races can be compared with 2026.

Phase 14 (Connecticut and Rhode Island, results reported by town):
- `npm run data:fetch:census-ct -- YYYY-MM-DD` stores the Census 2025 county-subdivision file for Connecticut
  (`census-cb-ct-cousub`). Its `COUNTYFP` is the planning region, so `npm run data:build` generates
  `data/crosswalk/ct_town_to_region.csv` (169 towns, 9 regions) from it. Do not edit that file by hand.
- `npm run data:fetch:pushbuild -- YYYY-MM-DD` now includes `ct.csv` and `ri.csv`. A new snapshot holds every file
  (the build reads the latest snapshot), so the earlier files are repeated byte for byte.
- `npm run data:fetch:medsl-town -- YYYY-MM-DD` stores, for CT and RI only, the 2024 President and Senate rows of the
  MEDSL precinct files (`medsl-2024-town`, a row subset, gzip). The town adapter (`pipeline/sources/medsl-town.ts`)
  sums them with the same per-precinct mode rule as Phase 13. The 2024 CT results therefore come from MEDSL town rows,
  not from the Secretary of the State (its results site has no scriptable export).
- Connecticut town labels resolve through `ct_town_to_region.csv` for the sources `pushbuild-2026` and
  `medsl-2024-town` only. Rhode Island towns resolve through `aliases.csv` rows (source `*`) to the 5 counties.
- Votes tied to no county go to a unit `{state FIPS}999` of kind `unallocated` (no geometry, listed in the data table, counted
  in statewide sums). Only Rhode Island has one (`44999`, ballots cast in the federal precinct), and a race has it only if
  the source reports votes there (the federal precinct votes for federal offices only).
- Maine, Massachusetts, New Hampshire and Vermont are unchanged: MA, NH and VT 2024 President use MEDSL's county
  file; Maine stays partial (overseas ballots belong to no town file) and the 2026 feed has no Maine or New Hampshire
  file, only a candidate list for Massachusetts, and Vermont statewide totals only.

Phase 15 (Alaska, mapped by its 40 state House districts, units `02H01` to `02H40`):
- `npm run data:fetch:census-sldl -- YYYY-MM-DD` stores the Census 2024 lower-chamber district file for Alaska
  (`census-sldl`).
- `npm run data:fetch:ak-doe -- YYYY-MM-DD 2024` (or `2026`) stores the Alaska Division of Elections "results by
  precinct" CSV and the statewide summary report PDF (`ak-doe-2024`, `ak-doe-2026`). A new snapshot of 2026 also needs
  its statewide totals re-read from the PDF into `data/reference/ak_summary_totals.csv` (typed by hand; the build fails
  unless they match the precinct sums) and the `as_of` date updated in `race_map.csv`.
- `pipeline/sources/ak-doe.ts` sums precinct, absentee, early and question rows to districts, using first-choice
  (first-round) votes. The district number is read from the precinct label by two strict patterns and checked against
  the House District contests in the same file. "HD99 Fed Overseas Absentee" goes to `02999` through `aliases.csv`
  (federal races only). The file has no write-in line: write-ins are ballots minus undervotes, overvotes and named votes.
- 2026 races are `unofficial` and Tier 1 checked against the summary report. 2024 President is `certified`: Tier 2
  against the MEDSL state file.
- Both years use the House plan in the Alaska Redistricting Board's May 15, 2023 Final Proclamation
  (https://www.akredistrict.org/2023-may-final-proclamation/; the Division's 2026 media packet names it). The two
  precinct files list the same 523 precincts, which `tests/data/alaska.test.ts` checks. Do not add a pre-2022 year
  without a plan crosswalk.
- `npm run data:fetch:pushbuild-ak -- YYYY-MM-DD` stores the feed's Alaska file (`pushbuild-2026-ak`). No race is built
  from it (it stopped at a partial count on 2026-11-06); a test uses it to show that its blank county rows are HD99.

Phase 16 (2026 results from state election offices: AL, CA, DE, NE, NM, SD, VT):
- `npm run data:fetch:state -- YYYY-MM-DD <source_id>` stores one state's files (omit the source id for all seven):
  `al-sos-2026`, `ca-sos-2026`, `de-doe-2026`, `ne-sos-2026`, `nm-sos-2026`, `sd-sos-2026`, `vt-sos-2026`. The
  addresses are in `pipeline/fetch/states-2026.ts`. After a new snapshot, update `as_of` in `race_map.csv`, then run
  `npm run data:build`. A few tests pin totals from the 2026-11-27 snapshots (`tests/data/states-gap.test.ts`).
- Adapters (`pipeline/sources/`): `al-sos.ts` sums one `.xls` precinct file per county and checks against the
  election-night export; `ca-sos.ts` reads the results API (one JSON per contest); `de-doe.ts` reads the county JSON;
  `results-export.ts` reads the county spreadsheet and totals CSV of the Nebraska, New Mexico and South Dakota sites;
  `vt-sos.ts` rolls town results up to counties with the town list in Vermont's election file.
- Only statewide candidate contests are mapped (no ballot measures, retention questions or U.S. House). Only Alabama
  and Vermont list write-ins; elsewhere total votes count the listed candidates.
- Kansas, Michigan, New Jersey and Wisconsin are `pending`; the reason for each is in
  `data/overrides/coverage_notes.csv` and `docs/coverage-2026.md`. To add one, put the official county file in
  `data/inbox/` and write its adapter.

Phase 17 (2026 results from state election offices: HI, KY, MA, MT, ND, NH, OR, WV, WY and the DC Board of Elections):
- The same command stores their files: `npm run data:fetch:state -- YYYY-MM-DD <source_id>` with `dc-boe-2026`,
  `hi-oe-2026`, `ky-sbe-2026`, `ma-sos-2026`, `mt-sos-2026`, `nd-sos-2026`, `nh-sos-2026`, `or-sos-2026`,
  `wv-sos-2026` or `wy-sos-2026`. Give a source id: without one the command fetches all 18 state sources and stops at
  the first snapshot that already exists. Addresses are in `pipeline/fetch/states-2026-group2.ts`; the West Virginia
  election number there is the one linked from sos.wv.gov for this election.
- After a new snapshot, update `as_of` (and the Montana precinct count in `method_note`) in `race_map.csv`, then run
  `npm run data:build`. `tests/data/states-gap-group2.test.ts` pins totals and the Phase 17 pending reasons.
- Adapters (`pipeline/sources/`): `county-grid.ts` is shared by `wy-sos.ts`, `nh-sos.ts` and `mt-or-export.ts`
  (county-by-candidate spreadsheets); `ma-sos.ts` sums towns to counties; `hi-oe.ts` sums precincts to counties by the
  `hi-oe-2026` rows in `aliases.csv` (a new precinct needs a new row); `ky-sbe.ts` reads the results site's HTML;
  `nd-sos.ts` reads the results service's JSON; `wv-sos.ts` the XML and CSV reports; `dc-boe.ts` the precinct CSV.
- Illinois, Maine, Mississippi, Nevada, New York and Tennessee are `pending`; the reason for each is in
  `data/overrides/coverage_notes.csv`. A site that refuses scripted requests is not worked around.

North Carolina 2026 (State Board of Elections, not the community feed, which had four counties rotated):
- Source `nc-sbe-2026`: the precinct results zip (summed to counties by `pipeline/sources/nc-sbe.ts`) and the
  statewide file of the results site, used as the check total. Refresh with
  `npm run data:refresh -- --source nc-sbe-2026 --as-of YYYY-MM-DD`. `tests/data/nc-sbe.test.ts` pins the 2026-11-28
  snapshot's date and four counties' votes.

Party alignment (owner-approved only): `data/overrides/alignment.csv` (`race_id, candidate_id, aligned, approved`) says
which side a candidate counts on in margin views when that differs from the listed party: `D`, `R`, or `O` for neither
side. `candidate_id` is the one in the race file. The build fails on an unknown race or candidate, adds a sentence to the
race's method note, and leaves the source's party label as it is. Run `npm run data:build` after editing; the approved
list is also pinned in `tests/data/alignment.test.ts`.

### Swing-map series data
Raw files used only by the swing-map series (`plantwo.md`, `progresstwo.md`). Each command writes a new dated
snapshot under `data/raw/` and refuses to overwrite one:

| Command | Source |
|---|---|
| `npm run series:fetch:fec` | Federal Election Commission presidential results, 2008 to 2024 |
| `npm run series:fetch:ga-sos` | Georgia Secretary of State results service (stops if a page is not official) |
| `npm run series:fetch:acs` | Census American Community Survey; needs `CENSUS_API_KEY` in `.env` |
| `npm run series:fetch:omb` | Metro area counties (OMB, July 2023) |
| `npm run series:fetch:census-500k` | 1:500,000 county boundaries |

`npm run series:check -- --state GA` loads the series defined in `data/series/GA/series.json`, checks every
election's county sums against official statewide totals (it fails if one is over the tolerance) and writes CSV
tables to `output/georgia/tables/`. `output/` is not committed.

`npm run series:build -- --state GA` draws the series' images as SVG and PNG under `output/georgia/<type>/`
(needs `npx playwright install chromium`). So far the types are `swing` and `metro_swing`. Options:
`--only swing`, `--pair 2020P,2024P`, `--metro arc11`, `--labels outside_metro` (statewide maps label only
highlighted counties outside the metro). A state is configured by `data/series/<ST>/series.json`; Alaska,
Connecticut, Maine, Missouri and Rhode Island are not supported.

## Status
v1 audit done (Phase 20). All planned phases are built. Not everything in the Definition of Done is met; read
`docs/V1_AUDIT.md`. In short: no 2026 race is certified yet, several states are still missing, some 2024 races have
no statewide total to check against, and no certified race is checked against a state's own certification document.
