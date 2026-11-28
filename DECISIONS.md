# Decisions

Format: ID, decision, reason. Changes require a new entry; don't rewrite history.

## Architecture
- D-001 Static site on GitHub Pages; no server or database. All queries are small comparisons of pre-built data.
- D-002 Commit both raw and processed data. CI stays offline and reproducible.
- D-003 `npm test` rebuilds data and byte-compares. Determinism is enforced, not assumed.
- D-004 Query-string state rather than hash or storage. Works on a static host and links are readable.
- D-005 No dynamic social preview in v1. A static host cannot produce per-URL metadata.

## Stack
- D-010 TypeScript for pipeline and UI. One language; metric and schema types are shared.
- D-011 Run pipeline with Node type stripping. Removes a runner dependency.
- D-012 Vite. Handles base path and bundling with little configuration.
- D-013 No UI framework. The app is one view with a few controls.
- D-014 SVG with d3-geo. About 3,100 counties is workable in SVG; SVG makes PNG export and per-unit accessibility simple, and needs no tile service. MapLibre rejected for this reason.
- D-015 mapshaper for shapefiles to TopoJSON. Handles simplification with shared borders.
- D-016 csv-parse. Quoted fields appear in real data.
- D-017 Vitest and Playwright. PNG export and base-path loading need a real browser.
- D-018 Node scripts only. The owner develops on Windows; CI runs Linux.
- D-019 Pin Node 26 through .nvmrc to match the owner's machine.
- D-020 Use `curl` on the public API for deploy checks. `gh` is not installed.

## Data model
- D-030 unit_id is FIPS-based, with `02Hnn` for Alaska and `ss999` for unassignable votes.
- D-031 One current comparison geography. All races roll onto it, so any two races share units.
- D-032 Census 2025 cartographic county file. Latest confirmed vintage. us-atlas rejected: 2017 edition.
- D-033 Connecticut uses planning regions for all years. Matches current Census data and 2024 compilations.
- D-034 New England towns roll up to county in v1. Keeps one national unit type; towns are kept in raw.
- D-035 Alaska uses House districts. It's how results are reported; boroughs would need allocation estimates.
- D-036 Unmatched labels are errors. Silent mismatches are the worst failure in this kind of data.
- D-037 Fusion votes sum to the candidate. Observed in Connecticut 2026.
- D-038 Write-ins go to other_votes; named candidates are preserved.
- D-039 Ranked-choice uses first-round votes. Available for all units and comparable with other races.
- D-040 Never store percentages. Prevents accidental averaging.
- D-041 Suppressed values are null, not zero.
- D-042 Candidates identified from source data only.
- D-043 Row exclusions live in a documented override file.
- D-044 Status per race; mixed comparisons are labeled unofficial.

## Metrics and design
- D-050 Default margin is (D−R)/total, with a two-party toggle.
- D-051 Change is B−A; positive margin is Democratic.
- D-052 Show an exact decomposition of raw shift into margin and turnout effects. It explains midterm/presidential differences using arithmetic rather than a model.
- D-053 Margin is unavailable without both major groups, unless an override is approved. Avoids meaningless values.
- D-054 Fixed swing bins so maps are comparable; raw bins vary by view because county sizes vary too widely.
- D-055 Red/blue only for partisan metrics. Purple/green for candidate and turnout changes.
- D-056 National midterm view is an explicitly labeled mosaic, Senate first then Governor, with no national aggregate.
- D-057 Group selection limited to one state in v1.

- D-090 The national map is one TopoJSON (`geo/national.topo.json`: every county plus Alaska's House districts, simplified
  harder than the state files) drawn with d3-geo's `geoAlbersUsa`, which provides the Alaska and Hawaii insets. State
  borders and labels are derived in the browser from the unit ids; small eastern states are labeled in a side column.
- D-091 The national view offers only the single-race metrics (margin on either basis, raw margin). Its link uses `mode`
  plus `prefer=senate|governor`, a new parameter for the §7 toggle.
- D-092 Mosaic selection uses general elections of the latest non-presidential year in the manifest and takes a regular
  Senate seat before a special one. A state whose chosen race has no Democratic-Republican contest would be left
  blank, not switched to another race (none is at present).
- D-093 President totals sum every state result on the site and name the states left out, rather than being withheld
  because Maine and Missouri have none. The badge is unofficial when any shown state is.
- D-094 The national PNG grows in height to fit all sources. It carries method notes only for owner-chosen alignment and
  first-round counts; the page lists every note.
- D-095 The national map has one tab stop and arrow-key movement, since about 3,150 tab stops would be unusable. The data
  table is built only while open.
- D-096 A test requires a `race_map.csv` row for every contest in the 2026 feed where one named candidate appears in at
  least 95% of the state's counties. Yes/no answers are skipped by pattern; the Arkansas measures and the Idaho advisory
  question are listed by name in the test. It does not cover state election office files.
- D-097 `race_map.csv` gains `certified_source` and `certified_date`. A race shown as certified needs both, certified
  independent totals and a passing Tier 2; the build fails otherwise. A race that records a certification and fails any
  check stops the build instead of being dropped as partial. MEDSL rows marked certified with no certification recorded
  are still held back as partial when Tier 2 fails (Phase 12 behavior, five rows).
- D-098 The 69 certified 2024 races record what their status already rested on: the MEDSL state file and its version
  date, 2025-11-20. No race changed status.
- D-099 Extra guards beyond the plan: a certified feed race needs county data dated on or after the certification date,
  and no certified race may keep "unofficial", "election night" or similar wording. The feed is never a Tier 2 source,
  nor is the file the county values came from.
- D-100 A feed refresh writes a complete new snapshot (the other states' files copied unchanged, each with its own
  address in SOURCE.json). A refresh that does not build is rolled back. State office sources need `--as-of`.
- D-101 Texas golden tests build from the pinned snapshot and pinned race_map rows; browser golden tests serve that data
  to the page. Separate tests check the published data. Other states' tests are not rebound yet (docs/REFRESH.md).
- D-102 "Last updated" is the newest as-of date of the races on screen. The manifest schema is unchanged.

## Sources
- D-060 pushbuild feed for unofficial 2026, pinned. CC0, with county rows for Texas confirmed. Treated as provisional.
- D-061 Texas 2024 from the Capitol Data Portal: state agency, scripted CSV, CC BY.
- D-062 MEDSL countypres for national 2024 President: CC0; manual because of its guestbook.
- D-063 tonmcg for cross-check only: its README disclaims authority.
- D-064 OpenElections excluded in v1 pending license clarity and coverage.
- D-065 Two-tier validation: same-feed sums don't independently prove correctness.
- D-066 Tolerances: certified max(50, 0.05%); unofficial max(50, 0.10%). Observed Texas 2024 D difference between sources was about 0.002%.
- D-067 Hand-collected official files are allowed; media tallies are not official.
- D-068 Phase 11 reads the same pinned pushbuild commit as Texas (56b4b49, results as of 2026-11-06) so every state shares one as-of date; a newer feed is a Phase 19 refresh.
- D-069 Only statewide candidate contests are races. Ballot measures and yes/no retention questions are not mapped; multi-seat statewide courts are separate races per seat.
- D-070 A feed race that fails Tier 1 or lacks a county is marked `partial` and not emitted, rather than failing the whole build. Other sources still fail the build.
- D-071 Rows whose candidate name is a write-in bucket (e.g. `Unofficial Write-in`) go to `other_votes`, matched by name as well as party.
- D-072 The State picker reloads the page with `?state=XX`: new geometry, races and defaults, no cross-state state to carry over.
- D-073 Alaska 2026 and 2024 come from the Division of Elections precinct files, not the pinned feed (owner-approved, Phase 15). The feed stopped at a partial count; the state's file is the one the feed was parsed from. Supersedes D-068 for Alaska only.
- D-074 Alaska's HD99 (federal overseas absentee) votes go to unit `02999` (owner-approved, Phase 15). The feed's blank county rows are these votes, not copies of the statewide rows as MASTER_PLAN Phase 15 assumed.
- D-075 Alaska write-ins are derived per precinct as ballots minus undervotes, overvotes and named votes; the sums equal the summary report's write-in lines.
- D-076 Phase 16 states come from their own election office's files or public endpoints, never the community feed or media. A site that refuses scripted requests is not worked around; the state stays `pending` until a file is downloaded by hand or the site publishes one.
- D-077 Small readers for `.xls` and `.xlsx` (`pipeline/lib/`) instead of a spreadsheet dependency. They read cell values only and throw on anything else.
- D-078 Alabama county values come from the later precinct files; the Tier 1 total is the Secretary of State's earlier election-night export (the precinct files have no statewide row). Same publisher, different count, so small differences are expected and stay inside the §6 tolerance.
- D-079 Phase 16 races are all `unofficial`, including those the state marks official: certification needs a recorded Tier 2 check (Phase 19).
- D-083 Phase 17 follows D-076 and D-079. "Refuses" means an error status, a browser challenge or a cookie loop answering the pipeline's own client with its default headers; no header is changed and no challenge is answered. New Hampshire's spreadsheet server and West Virginia's reporting service refused a `curl` request and answered that client.
- D-084 An official state results service counts as a state source wherever it is hosted: West Virginia's vendor-hosted reports (linked from sos.wv.gov) and the Massachusetts, DC and Kentucky sites. The allowed hosts are listed in `states-gap-group2.test.ts`.
- D-085 Hawaii precincts map to counties by explicit alias rows derived from the county contests on each precinct's ballot. Precinct 13-09, which has none, goes to Maui, as the state's Maui County report does; Kalawao stays blank, as in 2024.
- D-086 DC's two statehood delegation seats are their own offices (`statehood-senator`, `statehood-representative`), never `us-senate`. The Delegate to the U.S. House is left out like other U.S. House races. DC counts are first choices.
- D-087 Kentucky's pages give a party number, not a name; the adapter's number-to-party table is checked in a test against an official county recap stored with the snapshot.
- D-088 Owner-approved (2026-11-27): `data/overrides/alignment.csv` sets the side a candidate counts on in margin views. Democratic side: the independents named there in the 2024 Nebraska and Vermont and the 2026 Idaho, Montana, Nebraska and South Dakota Senate races. In Montana the Democratic nominee counts on neither side (`aligned: "O"`, added to §3.7 with the owner's choice). The source's party and group are unchanged, validation ignores alignment, and each aligned race says so in its method note (on the page and in the PNG).
- D-089 `DEMOCRATIC`, `DFL` and `GOP` are read as major parties (`DFL` keeps its own label). Before this, 11 candidates on the map and one in the partial Missouri auditor race were grouped as other (owner approved the fix, 2026-11-27).
- D-103 (Phase 20) Every state and DC is in the State list; the list comes from units.json, not from the races. A state page names its gaps from the manifest coverage rows, and a state with no race shows only those reasons.
- D-104 (Phase 20) "Pending" independent validation is written under the sources and in the national badge note, from validation.tier2. docs/unofficial-races.md is generated by the build so that the list cannot go stale.
- D-105 (Phase 20) State-map units are toggle buttons in a group, each still a tab stop, with a skip link past the map. The roving tab stop of the national map (D-095) was not copied, to avoid changing how state maps are used.
- D-106 (bug fix, owner choice 2026-11-28) North Carolina 2026 is read from the State Board of Elections (`nc-sbe-2026`), not the community feed, whose rows for McDowell, Macon, Madison and Martin counties were rotated. A statewide check cannot see rows swapped between counties.

## Process
- D-080 Texas slice first, then features, then geographic breadth. Proves the path before scaling.
- D-081 Golden test values bind to pinned snapshots so refreshes don't break them.
- D-082 Phase 1 renames local `master` to `main`.
