import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import type { Unit } from './geo.ts';

export interface Alias {
  source_id: string;
  state_po: string;
  source_label: string;
  unit_id: string;
}

/** Lookup-only normalization: uppercase, strip accents and punctuation, collapse spaces. */
export function normLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Exclusion {
  source_id: string;
  state_po: string;
  source_label: string;
  reason: string;
}

export class Crosswalk {
  private readonly names = new Map<string, string>();
  private readonly specific = new Map<string, string>();
  private readonly generic = new Map<string, string>();
  private readonly ambiguous = new Set<string>();
  private readonly fips = new Map<string, string>();
  private readonly excluded = new Set<string>();
  readonly units: Unit[];
  readonly unitIds: Set<string>;

  constructor(units: Unit[], aliases: Alias[], exclusions: Exclusion[] = []) {
    this.units = units;
    this.unitIds = new Set(units.map((u) => u.unit_id));
    for (const u of units) {
      const k = `${u.state_po}|${normLabel(u.name)}`;
      if (this.names.has(k)) this.ambiguous.add(k);
      this.names.set(k, u.unit_id);
      this.fips.set(u.state_po, u.unit_id.slice(0, 2));
    }
    for (const e of exclusions) this.excluded.add(`${e.source_id}|${e.state_po}|${normLabel(e.source_label)}`);
    for (const a of aliases) {
      if (!this.unitIds.has(a.unit_id)) throw new Error(`Alias ${a.source_label} points at unknown unit ${a.unit_id}`);
      const k = `${a.state_po}|${normLabel(a.source_label)}`;
      if (a.source_id === '*') this.generic.set(k, a.unit_id);
      else this.specific.set(`${a.source_id}|${k}`, a.unit_id);
    }
  }

  /** True when overrides/excluded_rows.csv documents that rows with this label are not county data. */
  isExcluded(sourceId: string, statePo: string, label: string): boolean {
    return this.excluded.has(`${sourceId}|${statePo}|${normLabel(label)}`);
  }

  stateFips(statePo: string): string {
    const f = this.fips.get(statePo);
    if (f === undefined) throw new Error(`Unknown state ${statePo}`);
    return f;
  }

  /** Sorted unit ids for one state. */
  stateUnits(statePo: string): string[] {
    return this.units
      .filter((u) => u.state_po === statePo)
      .map((u) => u.unit_id)
      .sort();
  }

  /** Source alias, then generic alias, then exact unit name in the state. Never fuzzy. */
  resolve(sourceId: string, statePo: string, label: string): string {
    const k = `${statePo}|${normLabel(label)}`;
    const byName = this.ambiguous.has(k) ? undefined : this.names.get(k);
    const id = this.specific.get(`${sourceId}|${k}`) ?? this.generic.get(k) ?? byName;
    if (id === undefined) {
      throw new Error(`Unmatched geography label "${label}" (${sourceId}, ${statePo}). Add a row to aliases.csv.${this.ambiguous.has(k) ? ` (the name is ambiguous in this state)` : ""}`);
    }
    return id;
  }
}

/**
 * Sources that report Connecticut by town. Their town labels resolve through ct_town_to_region.csv. It is not a
 * generic alias, because MEDSL's county file names the 8 old counties with words that are also town names (Fairfield).
 */
export const CT_TOWN_SOURCES = ['pushbuild-2026', 'medsl-2024-town'];

/** `ctTownCsv` is the freshly built table (the build passes it); otherwise the committed file is read. */
export function loadCrosswalk(root: string, unitsCsv: string, ctTownCsv?: string): Crosswalk {
  const units = parse(unitsCsv, { columns: true, skip_empty_lines: true }) as Unit[];
  const aliases = parse(readFileSync(join(root, 'data/crosswalk/aliases.csv'), 'utf8'), {
    columns: true,
    skip_empty_lines: true,
  }) as Alias[];
  const exclusions = parse(readFileSync(join(root, 'data/overrides/excluded_rows.csv'), 'utf8'), {
    columns: true,
    skip_empty_lines: true,
  }) as Exclusion[];
  const towns = parse(ctTownCsv ?? readFileSync(join(root, 'data/crosswalk/ct_town_to_region.csv'), 'utf8'), { columns: true, skip_empty_lines: true }) as { town: string; unit_id: string }[];
  for (const t of towns) for (const source_id of CT_TOWN_SOURCES) aliases.push({ source_id, state_po: 'CT', source_label: t.town, unit_id: t.unit_id });
  return new Crosswalk(units, aliases, exclusions);
}
