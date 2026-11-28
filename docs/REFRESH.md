# Refreshing data and certifying results

Run everything from the repository root, on an up-to-date `main` with a clean working tree (`git status`), after
`npm ci`.

## What "certified" means here

A race is shown as certified only when all of this is true. `npm run data:build` stops otherwise.

1. Its row in `data/overrides/race_map.csv` has `status` = `certified`, a `certified_source` (the `https` address
   where the certification is published) and a `certified_date` (`YYYY-MM-DD`, not before election day).
2. `data/reference/statewide_totals.csv` has totals for the race, every one with `status` = `certified`, an `https`
   `source_url` and a `retrieved` date.
3. Those totals are independent: not from the file the county values came from, and not from the community feed.
4. **Tier 2 passes:** the county sums match the totals within the larger of 50 votes and 0.05% (MASTER_PLAN §6).
5. For races read from the community feed, the county results are dated (`as_of`) on or after `certified_date`.
6. `source_label` and `method_note` no longer say unofficial, semi-official, election night or "until certification".

Never widen a tolerance, never change a number so that it matches, and never enter numbers from news media or
Wikipedia.

## Refresh a source

```
npm run data:refresh -- --source pushbuild-2026 --state TX
```

This downloads the state's file from the latest upstream commit, writes a new snapshot under `data/raw/`, sets
`as_of` on that state's rows in `data/overrides/race_map.csv`, rebuilds, prints a report of every vote that changed
and adds it to `docs/CHANGELOG-DATA.md`.

| Option | Meaning |
|---|---|
| `--source` | `pushbuild-2026`, or a state election office source such as `ky-sbe-2026` |
| `--state` | Required for `pushbuild-2026` |
| `--commit` | A specific upstream commit of the feed (default: the latest) |
| `--date` | Name of the new snapshot (default: today). It must not be before the latest snapshot |
| `--as-of` | "Results as of" date. For the feed it defaults to the newest time in the file (US Eastern). Required for state office sources: take it from the publisher's file or page |

- "byte-identical ... Nothing was written": the publisher has not changed the data.
- "The new data does not build, so nothing was changed": the message says why (for example an unmatched county
  label, or a certified race that no longer matches its total). The new snapshot has been removed again.
- "NO LONGER ON THE MAP" in the report: a race now fails its internal check and has dropped off the site. Do not
  commit unless that is what you want.
- Read the report before committing. Large or unexpected changes need an explanation.
- To discard an uncommitted refresh: `git restore data/overrides data/crosswalk public docs`, then delete the new
  directory under `data/raw/<source>/` and any other new files `git status` lists under `public/` (all untracked).
  Never edit or delete a committed snapshot.
- A feed snapshot repeats the other states' files (each snapshot must be complete), so every refresh adds their size
  to the repository again.

Sources without a refresh command (the 2024 files from MEDSL, the Texas Legislative Council, tonmcg, Census and the
Alaska precinct files) have their own `data:fetch` scripts in `README.md`.

## Certify the 2026 Texas races after the canvass

You can certify one race or all of them; the steps are the same. The Texas race ids are in `race_map.csv`
(`2026-TX-...-gen`).

### 1. Get the official statewide totals

Wait until the state canvass is complete. From the Texas Secretary of State's official canvass (or another official
state publication of the certified totals), note:

- each candidate's statewide votes,
- the address of the document or page,
- the date of the canvass,
- the date you retrieved it.

Keep your own copy of the document.

### 2. Refresh the county results

```
npm run data:refresh -- --source pushbuild-2026 --state TX
```

Continue only if the county results now reflect the canvass:

- Look at the upstream commit in the report
  (`https://github.com/pushbuild/us-2026-election-results/commits`) and confirm it says it carries post-canvass or
  official results. The date check in the build only knows when the file was fetched, not what is in it.
- The report's "Results as of" date must be on or after the canvass date.
- If the command says nothing changed and the current `as_of` is before the canvass, **stop**: the feed has not been
  updated, and the election-night counties must not be certified. Try again later. If the feed is never updated, a
  developer has to add a source that reads official county results.

### 3. Enter the totals

Open `data/reference/statewide_totals.csv` in a text editor (not a spreadsheet program, which rewrites dates) and add
one row per candidate under this header:

```
race_id,candidate_match,votes,total_votes,status,source_url,retrieved,note
```

Example rows. **Replace every value**, including the zeros and the address:

```
2026-TX-us-senate-gen,TALARICO,0,0,certified,https://REPLACE.example/canvass,2026-12-31,Texas SOS official canvass
2026-TX-us-senate-gen,PAXTON,0,0,certified,https://REPLACE.example/canvass,2026-12-31,Texas SOS official canvass
```

- `candidate_match`: a part of the candidate's name in capitals, usually the surname, that matches exactly one
  candidate of the race. Names are in `public/data/v1/races/2026/TX/<race_id>.json`. If two candidates share a
  surname, use the full name.
- Enter every candidate on the ballot. The check requires the Democrat, the Republican and the three with the most
  votes.
- `votes` and `total_votes`: whole numbers without commas. `total_votes` is recorded but not checked.
- A value containing a comma or quote goes in double quotes, with inner quotes doubled.

### 4. Mark the race certified

In `data/overrides/race_map.csv`, edit the race's row (again in a text editor). The columns are named on the first
line.

| Column | Value |
|---|---|
| `status` | `certified` |
| `certified_source` | the address of the canvass document or page |
| `certified_date` | the canvass date, `YYYY-MM-DD` |
| `source_label` | replace "election night feed", for example `Texas Secretary of State results after the canvass via pushbuild/us-2026-election-results` |
| `method_note` | empty, or a note that does not say the result is not final |

Leave `as_of` as the refresh set it. `certified_source` and `certified_date` are the last two columns.

### 5. Build

```
npm run data:build
```

| Message | What to do |
|---|---|
| `Tier 2 ... no rows in statewide_totals.csv` | The race id in your reference rows does not match |
| `Tier 2 ... 0 reference rows match` or `2 reference rows match` | Fix `candidate_match` |
| `Tier 2 ... FAILED` with differences | Check for typing mistakes. If your numbers are right, the county data does not match the canvass: do not certify. Set the row back to `unofficial`, clear the two certification columns and remove your reference rows |
| `... cannot be certified:` followed by reasons | Fix each reason listed |
| `county results are as of ..., before the certification` | Go back to step 2 |

### 6. Record it

Add an entry at the top of the list in `docs/CHANGELOG-DATA.md`:

```
## YYYY-MM-DD: certified 2026-TX-us-senate-gen
- Source: <address>, canvass of YYYY-MM-DD.
```

### 7. Test, publish and check

```
npm test
git add data/raw data/overrides data/reference data/crosswalk public docs
git status
git commit -m "Certify 2026 Texas results"
git push
```

Do not push if a test fails. Leave `data/inbox/` (your own downloads) out of the commit.

Then check that the Actions run for your commit succeeded:

```
curl -s "https://api.github.com/repos/antimatterhut/electionShifter/actions/runs?branch=main&per_page=1"
```

Open `https://antimatterhut.github.io/electionShifter/?state=TX`. When both races on screen are certified, the badge
reads CERTIFIED; the sources below the map name each race's status. Update `PROGRESS.md`.

### Undo a certification

Set `status` back to `unofficial`, empty `certified_source` and `certified_date`, restore the old `source_label` and
`method_note`, then run `npm run data:build` and `npm test`.

## Other states

The same rules and the same build checks apply to every state. **The test suite is only prepared for Texas:** several
tests of other states state that their 2026 races are unofficial and give their current dates (in
`tests/data/states-2026.test.ts`, `nc-sbe.test.ts`, `states-gap.test.ts`, `states-gap-group2.test.ts`, `alaska.test.ts` and
`new-england.test.ts`, and some browser tests). Refreshing or certifying those states needs a developer to bind those
tests to their snapshots first, as `tests/pinned.ts` does for Texas.

## The 2024 certified races

Their `certified_source` is the MEDSL 2024 statewide file and `certified_date` its version date, 2025-11-20. That is
what their certified status has rested on (MEDSL marks none of those rows unofficial and Tier 2 passes against the
file). It is not a copy of each state's canvass document. To strengthen one, replace its reference rows with the
state's official totals (`npm run data:reference` keeps hand-entered rows) and change `certified_source` and
`certified_date` to the state's publication.

Five rows say `certified` but fail Tier 2 and have no certification recorded (2024 President ME and MO; Senate ME, MS
and VA). They are not shown on the site.
