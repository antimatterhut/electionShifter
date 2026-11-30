# plantwo: Georgia swing-map series

Status: **approved 2026-11-29 (D1: certified; other decisions at their defaults).** Progress: `progresstwo.md`. Written 2026-11-29.

Goal: publication-quality maps and charts of Georgia's county results, 2008 to 2026. Every capability is
state-agnostic and driven by config; Georgia is the first configured state. The existing web app and its
50-state data stay as they are.

---

## Current state

### Data in the project

| Source | Years and races | Georgia | Storage and join |
|---|---|---|---|
| `medsl-countypres` (MIT Election Data + Science Lab, Dataverse, version 2026-02-25) | President, 2000–2024 in the file; **only 2024 is used** | 2008–2024: 159 counties in every year, no missing FIPS, no non-numeric votes. 2020 has four vote-mode rows per candidate and no TOTAL row; the existing mode rule sums them | Tab file in `data/raw/`; 5-digit FIPS first, then `aliases.csv`. No fuzzy matching |
| `pushbuild-2026` (community feed that reads state sites) | 2026 statewide races | 11 races including U.S. Senate, 159 counties, **unofficial, as of 2026-11-06** | CSV in `data/raw/`; county name to FIPS through the alias table |
| Other sources (TLC, MEDSL 2024 files, state election offices) | 2024 and 2026 | 2024 President (from `medsl-countypres`, certified on MEDSL's own state file) | Same pattern |
| `census-cb` (`cb_2025_us_county_5m`) | County geometry | All 159 | Geometry id = GEOID |

Processed output is `public/data/v1/` (manifest, units, TopoJSON, one JSON per race: integer votes by
unit). It is generated only by `npm run data:build`. Raw snapshots are immutable and hashed.

**Not in the project:** presidential results before 2024 in processed form, national presidential totals,
any national U.S. House total, any Census ACS data, any metro-area definition, independent official
totals for Georgia 2008–2020.

### Map rendering

- Libraries: `d3-geo` and `topojson-client` at run time; `mapshaper` builds geometry. No chart library.
- Projection: conic equal-area rotated to 100°W for every state but Alaska, so **Georgia is drawn visibly
  tilted**. The national view uses `geoAlbersUsa`.
- Color (`src/domain/scales.ts`): symmetric ColorBrewer-derived ramps, neutral gray center. Fixed bins for
  margin points (1, 3, 6, 10, 15, 25, 40, 60). Raw-vote scales are continuous symmetric-log **fitted to
  each view**, so two raw-vote maps are not comparable. Purple/green for turnout and candidate change.
- Output: interactive SVG in the browser; PNG download only (1600×1000 layout drawn at 3200×2000). No SVG
  download, no batch rendering, no county labels on maps, no zoom to a region, no charts.
- Metrics (`src/domain/`): margin (total or two-party basis), swing, raw margin, raw shift, turnout change,
  group aggregation. No trend, shares, retention or flips.

### Tests and validation

`npm test` = type check, byte-for-byte rebuild of processed data from raw (`pipeline/cli.ts verify`),
Vitest unit and data tests, Vite build, Playwright (Chromium). `npm run test:live` checks the deployed
site. Validation: Tier 1 (county sums vs same source's statewide row) and Tier 2 (independent total);
certified tolerance `max(50 votes, 0.05%)` (MASTER_PLAN §6). A test forbids candidate names in `src/` and
`pipeline/`.

### Checked during this audit

Downloads made to a temporary folder only; none is in the repo yet.

- **Georgia certified 2026 on 2026-11-20.** The Secretary of State's results service
  (`results.sos.ga.gov/results/public/api/elections/<locality>/11032026GeneralAndSpecialElection/data`)
  answers without a key, marks the results official, and serves statewide and county pages.
- It differs from the project's Nov. 6 snapshot:

  | 2026 U.S. Senate | Project (Nov. 6) | Official (Nov. 20) | Difference |
  |---|---|---|---|
  | Democratic | 2,466,695 | 2,469,059 | +2,364 (0.096%, **over tolerance**) |
  | Republican | 1,712,586 | 1,713,673 | +1,087 (0.063%, **over tolerance**) |
  | All votes | 4,179,281 | 4,182,732 | +3,451 |

- Presidential statewide totals, project dataset vs official (FEC "Federal Elections"; 2024 from the
  Georgia SOS service):

  | Year | D: dataset / official | R: dataset / official | Result |
  |---|---|---|---|
  | 2008 | 1,844,137 / 1,844,123 | 2,048,744 / 2,048,759 | differs by +14 / −15 |
  | 2012 | 1,773,827 / not read yet | 2,078,688 / not read yet | the project's `.xls` reader rejects a formula in the FEC file |
  | 2016 | 1,877,963 / 1,877,963 | 2,089,104 / 2,089,104 | exact |
  | 2020 | 2,474,507 / 2,473,633 | 2,461,837 / 2,461,854 | differs by **+874** / −17 |
  | 2024 | 2,548,017 / 2,548,017 | 2,663,117 / 2,663,117 | exact |

  The 2008 and 2020 differences are inside the existing certified tolerance.
- National two-party margins computed from the dataset (all rows, including votes with no county):
  2008 D+7.36, 2012 D+4.02, 2016 D+2.22, 2020 D+4.53, 2024 R+1.50. Not yet compared with an official total.
- The Census API now answers "Missing Key" to keyless requests. ACS bulk files download without a key but
  are large (2012 Georgia: 238 MB; 2024 education table: 92 MB).
- Reachable: Census `cb_2025_us_county_500k.zip` (11.8 MB), OMB July 2023 metro delineation file (lists
  29 counties for the Atlanta metro), FEC result spreadsheets for 2008–2020 and 2024.
- Virginia is supported (133 units). Its 2008–2016 rows include the former Bedford city (51515), which
  needs a crosswalk to 51019.

### Gaps against the deliverables

| # | Deliverable | Why it cannot be produced today |
|---|---|---|
| 1 | Swing maps | 2008–2020 not processed; no batch renderer |
| 2 | Trend maps | No national totals, no trend math. 2026 option (a) also lacks any national House total |
| 3 | Raw margin change maps | Metric exists, but scale differs per view and earlier years are missing |
| 4, 6 | Metro and rest-of-state maps | No region definitions, zoom, masking or boundary outline |
| 5, 10 | Metro share and contribution charts | No regions, no charts |
| 7 | Highlighted counties | No labels, no label placement, no line charts |
| 8, 11, 12 | Growth, retention, flip maps | Earlier years missing; no flip logic; no sequential or categorical scales |
| 9 | Proportional circles | No symbol map |
| 13 | Scatterplots | No ACS data, no charts |
| 14 | Counter-current map | 2012 not processed |
| 15 | Virginia comparison | No Virginia history processed, no Northern Virginia definition |

### Things to know before writing the essay

Preliminary, from the project's current data (2026 unofficial); Phase 2 re-verifies them.

- **121 of 159 counties swung Republican from 2012 to 2024.** The counter-current map will be most of the
  state by county count.
- All 159 counties swung toward the Democrat from 2024 to 2026. That pair compares a presidential race
  with a midterm Senate race in which about 80% as many votes were cast. Every such image will say so.
- 18 counties changed winner at least once since 2008; 9 changed more than once.

---

## Decisions needed before implementation

Each has a default. "Approved" with no other comment means the defaults, except D1, which needs an
explicit answer because your instruction and the verification rule conflict.

| # | Question | Recommendation / default |
|---|---|---|
| D1 | **2026 source.** You asked for the project's existing source (Nov. 6 feed), but it cannot pass "statewide totals match official certified totals" (table above) | **Recommended:** use the Georgia SOS certified results for this series (the same office the feed reads, 17 days later). Alternative: keep the feed; every 2026 image then says UNOFFICIAL and the 2026 statewide check is recorded as **failed** |
| D1b | May 2026 be labeled certified? The county and statewide figures come from the same office | Label it "Certified by Georgia SOS, 2026-11-20" once county sums equal the statewide figures, with that basis written in `progresstwo.md`. If you want an independent second publication, it stays UNOFFICIAL |
| D1c | Update the web app's Georgia 2026 races too? | No. Out of scope; the web map and the essay images will differ slightly until you ask |
| D2 | 2008 and 2020 do not match official totals exactly | Accept within the existing tolerance and list every difference. Never widen it. Exact matching would need a different county source for those years |
| D3 | ACS access | You create a free Census API key and put it in `.env` as `CENSUS_API_KEY`. Fallback: bulk files, keeping only county rows plus the sha256 of each full download |
| D4 | `progress.md` and the existing `PROGRESS.md` are **the same file on Windows** | Use `progresstwo.md` for this work; `PROGRESS.md` gets a one-line pointer |
| D5 | Commit the images? The repository is public | Do not commit `output/` (add to `.gitignore`). Images rebuild from committed data with one command |
| D6 | Consistent fonts | Add Source Sans 3 (SIL OFL) under `assets/fonts/` and embed it in each SVG. No new npm dependency |
| D7 | Flip map for counties that flipped more than once | Color by the most recent flip (hue = current winner); hatch counties that ended on their 2008 side; list every county's history in a table |
| D8 | 2026 national U.S. House baseline | No official national figure was found or exists in the project. Build the option; leave it off until you supply a sourced file. Default stays state-relative |
| D9 | Northern Virginia definition | Match like with like: with the 29-county Atlanta metro, the Virginia part of the Washington metro (OMB 2023); with the 11-county region, the Northern Virginia Regional Commission members |
| D10 | Boundaries | Add the Census 1:500,000 county file for these images (the 1:5,000,000 file looks coarse when zoomed). The web app keeps its own |

Approving this plan also approves, per CLAUDE.md's "ask first" rule: the new directory `data/series/`, the
new raw sources in Phase 1, and the alias rows for Bedford city. No change to the manifest or race-file
schema. This work sits outside MASTER_PLAN (which lists 2008–2020 as future phases) and adds nothing to the
web app.

---

## Definitions (all configurable)

| Term | Definition |
|---|---|
| Margin | Two-party, points: `100 × (D − R) / (D + R)`. Raw margin `D − R` also kept |
| Swing | `margin(later) − margin(earlier)` per county |
| Trend, presidential pairs | county swing − national two-party swing, national from `medsl-countypres` |
| Trend, pairs ending in 2026 | **(b) default:** county swing − statewide swing, subtitle "relative to Georgia's swing". **(a):** county swing − (national House 2026 margin − national presidential margin of the earlier year); disabled until D8 has a source |
| Net-vote change | `(D − R)later − (D − R)earlier` |
| Votes cast | Total votes in the contest (not ballots cast). Source differences in write-in coverage are reported |
| Share of statewide vote | region votes cast / state votes cast |
| Growth | `votes2024 / votes2008 − 1` |
| Retention | `votes2026 / votes2024` |
| Winner and flip | Larger of D and R. A flip is a change of winner between consecutive series elections |
| Pairs | 2008→2012, 2012→2016, 2016→2020, 2020→2024, 2024→2026, 2012→2024, 2008→2026 |
| `msa29` | OMB 2023 Atlanta metro, generated from the delineation file |
| `arc11` | Cherokee, Clayton, Cobb, DeKalb, Douglas, Fayette, Forsyth, Fulton, Gwinnett, Henry, Rockdale (source URL recorded in config) |
| `rings` | Core: Fulton, DeKalb, Clayton. Inner: Cobb, Gwinnett, Henry, Douglas, Rockdale. Outer: rest of `msa29` |
| Rest of state | Every county outside the chosen metro definition |
| Highlighted (FIPS) | 13135, 13121, 13117, 13067, 13151, 13113, 13153, 13051, 13303, 13073 |

---

## Design

- **Canvas:** 800 px wide logical layout, PNG at 2x = 1600 px wide; the same drawing saved as SVG with the
  font embedded. Height varies by chart type.
- **Every image:** title, one-line subtitle (metric and baseline), legend with units, source line, status
  line. Any image using unofficial data carries the UNOFFICIAL badge.
- **Point scales:** one fixed symmetric set of bins for all swing, trend, metro and rest-of-state maps,
  reusing the web app's blue/red ramps and neutral center. Bins start as the web app's; Phase 3 may adjust
  them once after looking at the distribution, then they are frozen for the series. Legend reads
  "toward D / toward R, points".
- **Raw-vote maps and circles:** one shared maximum computed over the whole series, not per image.
- **Turnout maps** (growth, retention): purple/green or sequential green, never red/blue (CLAUDE.md).
- **Lines:** thin light county borders; heavier metro outline.
- **Labels:** deterministic placement from real font widths, leader lines when a label cannot sit on its
  county; overlap is a test failure.
- **Projection:** conic equal-area centered on the state's own bounds (any state).
- **Names:** `ga_swing_2020_2024.png|svg`; a non-default metro adds a suffix (`..._arc11`).
- **Folders:** `output/georgia/{swing,trend,net_votes,metro_swing,metro_trend,rest_swing,rest_trend,share,counties,growth,circles,contribution,retention,flips,scatter,counter_current,compare,tables}/`

## Architecture

```
data/raw/…  →  pipeline/series (load, join, check)  →  in-memory county table
                      ↓ src/domain/series.ts (all percentages and math)
              pipeline/series/render (SVG strings)  →  output/<state>/…svg  →  Playwright  →  …png
data/series/<ST>/series.json  = elections, pairs, regions, highlights, baselines, titles
```

Each election is loaded into the existing race-file shape, so existing aggregation and metric functions are
reused. Config uses FIPS codes and holds no candidate names; names come from the data. Commands:
`npm run series:build -- --state GA [--only <type>] [--metro <id>]` and `npm run series:check -- --state GA`.
SVG output is deterministic. PNG bytes may differ between machines and are not compared.

---

## Phases

Rules for every phase:

- Create `progresstwo.md` before the first task. After **every task** add: date and time, phase and task,
  what changed, verification run with numbers, problems and fixes or open issues, next step.
- A task is done only when its verification passed. Resume from the last verified task.
- Tests are written with the code; bugs get a failing test first. Full `npm test` before every commit; push;
  confirm the Actions run and the live URL (CLAUDE.md).
- No estimated or hand-typed election numbers. A failed or refused download stops the task: log it and ask.
- Every phase ends with: existing tests pass, and a sample map for one other state renders correctly. In
  Phases 1 and 2 that is the existing browser tests that draw other states' maps; from Phase 3 it is also a
  North Carolina series map, opened and checked.

### Phase 1: Data acquisition

Tasks:
1. `.gitignore` entry for `output/` (D5); `.env.example` entry (D3).
2. Fetchers writing new immutable snapshots with SOURCE.json: `census-cb-500k` (D10); `omb-delineation-2023`;
   `fec-federal-elections` (2008, 2012, 2016, 2020, and 2024 presidential results); `ga-sos` (2024 and 2026
   statewide, and all 159 county pages for 2026; D1); `census-acs` (population 2008–2012 and 2020–2024,
   educational attainment 2020–2024, Georgia counties).
3. Extend the `.xls` reader to read a formula cell's stored result (needed for the FEC 2012 file).
4. `medsl-countypres` is already in the repo for all years; reuse it unchanged.

Files: `pipeline/fetch/{census-extra,fec,ga-sos,acs}.ts`, `pipeline/lib/xls.ts`, `pipeline/cli.ts`,
`package.json` (scripts), `data/raw/…`, `.gitignore`, `.env.example`, tests.

Verification:
- `raw-integrity` test passes for every new snapshot (sha256 and size).
- Each file parses: FEC yields one Georgia D and R presidential total per year; `ga-sos` has 159 county
  pages plus statewide, all marked official; ACS returns 159 Georgia counties per table and vintage; OMB
  yields 29 Atlanta counties; the 500k file has 159 Georgia GEOIDs equal to `units.csv`.
- Failing test first for the `.xls` change; existing `.xls` tests unchanged.
- No secret in any committed file (search for the key's value); repo growth recorded.

### Phase 2: Series data layer and math

Tasks:
1. Config format and `data/series/GA/series.json`; regions (`msa29` from OMB, `arc11`, `rings`).
2. Loader: each election to one county table keyed by FIPS (President from `medsl-countypres`, 2026 per D1);
   national totals per year; ACS join.
3. `src/domain/series.ts`: swing, trend (both baselines), net-vote change, region sums (votes summed first),
   shares, growth, retention, winners and flips, counter-current set, contribution.
4. `series:check` writes deterministic tables: `county_results.csv`, `pairs.csv`, `verification.csv`,
   `metro_share.csv`, `flips.csv`.

Files: `data/series/GA/series.json`, `pipeline/series/{config,load,check,tables}.ts`, `src/domain/series.ts`,
`tests/unit/series-math.test.ts`, `tests/data/series-ga.test.ts`.

Verification:
- For each of the 6 elections after every join: exactly 159 counties, 0 unmatched FIPS, 0 nulls, 0 duplicates.
- An independent recount in the test (reading raw rows without the loader) equals D, R and total for every
  county and year, including 2020's summed modes.
- Statewide D and R vs official total for all 6 elections: dataset, official, difference, source recorded in
  `verification.csv` and `progresstwo.md`. Fails above `max(50, 0.05%)` (D2). Total votes compared and reported.
- National two-party margin per year compared with the FEC national figures; differences recorded.
- Hand-computed unit tests (arithmetic written out in the test, from raw rows): margin, swing, national
  trend and state-relative trend for Gwinnett, Washington and one small county; a flip-twice county; a group
  sum that differs from an average of percentages.
- `msa29` has 29, `arc11` 11, rings are 3 + 5 + 21 = 29 and disjoint; ring and rest-of-state votes sum to the
  state total exactly, and shares sum to 100% (within 1e-9) every year.
- Vote-weighted county swing sanity check: statewide swing computed from summed votes equals the difference
  of statewide margins.
- Two builds of the tables are byte-identical.

### Phase 3: Rendering foundation and design sample

Tasks:
1. Font and text measurement (small TrueType width reader).
2. SVG layout: header, status badge, map frame, legend, source line; projection fitted to the state; borders
   and region outline; label placement with leader lines.
3. PNG export through the existing Playwright Chromium at 2x.
4. Sample images: `ga_swing_2020_2024`, `ga_swing_metro_2020_2024`, and one North Carolina swing map from a
   minimal `data/series/NC/series.json`.
5. **Stop and show you the samples. Continue only after you approve the look.**

Files: `assets/fonts/…`, `pipeline/lib/font.ts`, `pipeline/series/render/{theme,layout,legend,map,labels,png}.ts`,
`pipeline/series/build.ts`, `data/series/NC/series.json`, tests.

Verification:
- Tests: 159 county paths; fill of each hand-checked county matches its bin; legend, title, subtitle, source
  and status text present; UNOFFICIAL appears exactly when an input is unofficial; label boxes do not overlap
  each other or leave the canvas; SVG rebuild byte-identical; PNG header width 1600.
- A state without regions or highlights renders; an unsupported state (Alaska, Connecticut history) stops
  with a clear message.
- Visual: open each PNG; check legend, labels, overlap, scale, and legibility at 800 px display width.
  Findings and fixes logged.

### Phase 4: Map series (49 images)

Tasks: swing, trend, net-vote change, metro swing, metro trend, rest-of-state swing, rest-of-state trend,
each for all 7 pairs.

Files: `pipeline/series/render/` (map variants), `pipeline/series/build.ts`, tests.

Verification:
- All 49 SVG and PNG files exist with the naming rule.
- A test parses every map: identical bin edges and colors across all point maps; identical raw maximum across
  net-vote maps; county fills equal the values in `pairs.csv`; metro maps contain only metro counties;
  rest-of-state maps grey exactly the metro counties; 2026 trend subtitles name the state-relative baseline;
  2026 images carry the correct status.
- Visual: every PNG opened and checked one by one, with a per-file pass/fail line in `progresstwo.md`.
- `--metro arc11` renders one metro map correctly.

### Phase 5: Special maps (10 images)

Tasks: total-votes growth 2008→2024; proportional circles for each of 6 elections; retention 2026 vs 2024;
flip map (D7); counter-current 2012→2024 (counties with Republican gain colored by size, others grey, with
their count and share of votes stated).

Files: `pipeline/series/render/{circles,sequential,categorical}.ts`, `src/domain/series.ts`, tests.

Verification:
- Growth and retention extremes and three hand-computed counties match the tables; neither uses red/blue.
- Circle area is proportional to net votes (tested on radii), same size scale on all six, size legend present,
  larger circles drawn first so none hides a smaller one.
- Flip map counties and years equal `flips.csv`, checked against a recount from raw rows.
- Counter-current set equals counties with negative 2012→2024 swing; stated count and share match.
- Visual check of every PNG.

### Phase 6: Charts and tables (8 images)

Tasks: metro share by ring (line chart and table image, 2008–2026); small multiples of the 10 highlighted
counties with a shared axis and the state line; metro vs rest-of-state net votes by election; four
scatterplots (swing 2012→2024 and 2024→2026 against population growth and degree share, highlights labeled).
Both population-growth plots use ACS 2008–2012 to 2020–2024 growth, labeled as such: no ACS for 2026 exists.
The 2026 point is marked as a midterm on every line and bar chart.

Files: `pipeline/series/render/{axes,line,bars,scatter,table}.ts`, tests.

Verification:
- Plotted values equal the CSV tables (tested from the SVG data attributes); displayed shares add to 100.0.
- Contribution bars: metro net + rest net = statewide net for every election.
- Scatter: 159 points each, no nulls after the ACS join, 10 labels without overlap, axis ranges include all.
- Hand-computed degree share and growth for two counties.
- Visual check of every PNG.

### Phase 7: Virginia comparison, documentation, final review

Tasks:
1. `data/series/VA/series.json`, Bedford alias rows, Northern Virginia definitions (D9); chart of Northern
   Virginia's share of Virginia's presidential vote vs metro Atlanta's share of Georgia's, 2008–2024, with
   2026 added only if Virginia's 2026 Senate data passes its checks (status labeled either way).
2. README: setup, run, test, deploy and data refresh for the series, and how to configure a new state.
3. Final review of the whole set side by side.

Files: `data/series/VA/series.json`, `data/crosswalk/aliases.csv`, `pipeline/series/…`, `README.md`,
`PROGRESS.md`, `progresstwo.md`, tests.

Verification:
- Virginia: 133 units for every year, no unmatched FIPS (Bedford included), statewide totals against FEC
  with differences recorded (the known 2024 county-file gap included).
- Clean rebuild from an empty `output/` produces all 68 images (49 + 10 + 8 + 1) and byte-identical SVGs on a
  second run.
- Full `npm test` passes; no existing assertion weakened; `npm run test:live` passes after the last deploy.
- Final contact-sheet review of all images; any open issue listed plainly.

---

## Risks

| Risk | Handling |
|---|---|
| Georgia SOS service changes or refuses requests | The snapshot is stored once; stop and ask. No workaround of a refusal |
| An official file cannot be parsed | Stop, log, ask for another download; never retype numbers |
| 2012 official totals differ beyond tolerance | Stop and ask |
| Dense labels around Atlanta | Leader lines; if still unreadable, statewide maps label non-metro highlights and point to the metro inset (shown to you first) |
| "Any state" limits | Alaska (districts), Connecticut before 2024 (old counties), Maine, Missouri and Rhode Island (votes with no county) need extra work; the tool says so instead of drawing partial maps |
| CI time | Series tests render a sample, not all 68 images; full render is local |
