# Data changelog

What changed in the published data, newest first. `npm run data:refresh` adds its vote report here; add certification
entries by hand (see `docs/REFRESH.md`).

## 2026-11-28: North Carolina 2026 now from the State Board of Elections

- **Error fixed:** in the community feed (pushbuild, commit 56b4b499) four counties held each other's results in all
  five North Carolina races. The rows labeled Martin were McDowell's, McDowell's were Macon's, Macon's were Madison's
  and Madison's were Martin's. Statewide sums were unaffected, so Tier 1 passed.
- The five races are now built from the Board's precinct file (dated 2026-11-13), checked against its statewide file
  (2026-11-24). Source `nc-sbe-2026`, snapshot 2026-11-28. Status stays unofficial.
- U.S. Senate total votes in the four counties: McDowell 16,213 to 16,403; Macon 10,477 to 16,277; Madison 9,150 to
  10,510; Martin 16,363 to 9,187.
- The other 96 counties have later counts: total votes changed by at most 1.7% in any race. Statewide U.S. Senate:
  Cooper 2,467,972 to 2,480,640; Whatley 1,643,114 to 1,648,870; Bray 55,727 to 56,084; Dublin 36,405 to 36,710.

## 2026-11-27: certification evidence recorded; no votes changed

- `data/overrides/race_map.csv` has two new columns, `certified_source` and `certified_date`. They are filled for the
  69 certified races on the site (all 2024) with the MEDSL statewide file and its version date, 2025-11-20.
- The "as of" date of the two 2024 Nebraska Senate races was written `20251110`; it is now `2025-11-10`.
- No race's status and no vote value changed.
