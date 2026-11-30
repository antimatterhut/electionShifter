/** Reads a Census API table: a JSON array whose first row names the columns. */
export type AcsRows = Map<string, Record<string, number>>;

/** Estimates (columns ending in E) of `table`, by 5-digit county FIPS. */
export function parseAcs(bytes: Uint8Array, table: string): AcsRows {
  const raw = JSON.parse(new TextDecoder().decode(bytes)) as (string | null)[][];
  const [head, ...rows] = raw;
  const state = head?.indexOf('state') ?? -1;
  const county = head?.indexOf('county') ?? -1;
  const columns = (head ?? []).flatMap((h, i) => (new RegExp(`^${table}_\\d{3}E$`).test(h ?? '') ? [[h!, i] as const] : []));
  if (state < 0 || county < 0 || columns.length === 0) throw new Error(`Not a ${table} county table`);
  const out: AcsRows = new Map();
  for (const row of rows) {
    const fips = `${row[state]}${row[county]}`;
    if (!/^\d{5}$/.test(fips) || out.has(fips)) throw new Error(`${table}: bad or repeated county "${fips}"`);
    const values: Record<string, number> = {};
    for (const [name, i] of columns) {
      const v = Number(row[i]);
      // Negative values are the Census codes for "no estimate".
      if (row[i] === null || row[i] === '' || !Number.isInteger(v) || v < 0) throw new Error(`${table} ${name}, county ${fips}: no estimate ("${row[i]}")`);
      values[name] = v;
    }
    out.set(fips, values);
  }
  return out;
}
