# Data changelog

What changed in the published data, newest first. `npm run data:refresh` adds its vote report here; add certification
entries by hand (see `docs/REFRESH.md`).

## 2026-11-27: certification evidence recorded; no votes changed

- `data/overrides/race_map.csv` has two new columns, `certified_source` and `certified_date`. They are filled for the
  69 certified races on the site (all 2024) with the MEDSL statewide file and its version date, 2025-11-20.
- The "as of" date of the two 2024 Nebraska Senate races was written `20251110`; it is now `2025-11-10`.
- No race's status and no vote value changed.
