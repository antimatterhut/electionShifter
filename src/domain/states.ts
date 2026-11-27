// State display names and unit wording. Pure; no DOM.

export const STATE_NAMES: Readonly<Record<string, string>> = {
  AK: 'Alaska', AL: 'Alabama', AR: 'Arkansas', AZ: 'Arizona', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DC: 'District of Columbia', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', IA: 'Iowa', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', KS: 'Kansas', KY: 'Kentucky',
  LA: 'Louisiana', MA: 'Massachusetts', MD: 'Maryland', ME: 'Maine', MI: 'Michigan', MN: 'Minnesota',
  MO: 'Missouri', MS: 'Mississippi', MT: 'Montana', NC: 'North Carolina', ND: 'North Dakota',
  NE: 'Nebraska', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NV: 'Nevada', NY: 'New York',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VA: 'Virginia', VT: 'Vermont',
  WA: 'Washington', WI: 'Wisconsin', WV: 'West Virginia', WY: 'Wyoming',
};

export function stateName(po: string): string {
  return STATE_NAMES[po] ?? po;
}

/**
 * Name of a map unit as used in lists and tables. A Virginia independent city shares its name with
 * a county (Fairfax, Richmond, Roanoke), so cities are always marked.
 */
export function unitLabel(name: string, kind: string): string {
  return kind === 'independent_city' ? `${name} (city)` : name;
}

/** The word for a state's map units, used in interface text. Alaska reports by state House district. */
export interface UnitNoun {
  one: string;
  many: string;
  /** Capitalized singular, for headings. */
  title: string;
}

export const COUNTY_NOUN: UnitNoun = { one: 'county', many: 'counties', title: 'County' };
const DISTRICT_NOUN: UnitNoun = { one: 'district', many: 'districts', title: 'District' };

export function unitNoun(statePo: string): UnitNoun {
  return statePo === 'AK' ? DISTRICT_NOUN : COUNTY_NOUN;
}

/** True for the unit `{state FIPS}999`: votes tied to no map unit. It is in totals and the table, not on the map. */
export function isUnallocated(unitId: string): boolean {
  return /^\d{2}999$/.test(unitId);
}

/**
 * Heading for one unit: "Collin County", "Acadia Parish", "Fairfax (city)", "Capitol Planning Region". The unit that
 * holds votes tied to no county keeps its own name.
 */
export function unitTitle(name: string, kind: string, statePo: string): string {
  if (kind === 'independent_city') return unitLabel(name, kind);
  if (kind === 'planning_region') return `${name} Planning Region`;
  if (kind === 'unallocated') return name;
  if (kind === 'ak_house_district') return `House ${name}`;
  return `${name} ${statePo === 'LA' ? 'Parish' : 'County'}`;
}
