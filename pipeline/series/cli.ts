/** `npm run series:check -- --state GA`: verify a series and write its tables under output/<state>/tables/. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertVerified, verifySeries } from './check.ts';
import { loadSeries } from './load.ts';
import { buildTables } from './tables.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`);
  return value;
}

const [command, ...args] = process.argv.slice(2);
try {
  const state = option(args, 'state');
  if (command !== 'check' || state === undefined) throw new Error('usage: node pipeline/series/cli.ts check --state XX');
  const series = loadSeries(root, state);
  const verification = verifySeries(series);
  const dir = join(root, 'output', series.config.slug, 'tables');
  mkdirSync(dir, { recursive: true });
  const tables = buildTables(series, verification);
  for (const [name, text] of tables) writeFileSync(join(dir, name), text);
  for (const c of verification.checks) {
    const diff = c.measure.includes('margin') ? c.difference.toFixed(4) : String(c.difference);
    console.log(`${c.election} ${c.scope.padEnd(8)} ${c.measure.padEnd(24)} dataset ${c.dataset} official ${c.official} diff ${diff} ${c.result}`);
  }
  console.log(`Status: ${[...verification.status].map(([id, s]) => `${id} ${s}`).join(', ')}`);
  console.log(`Wrote ${tables.size} tables to output/${series.config.slug}/tables/`);
  assertVerified(verification);
} catch (e) {
  console.error(`series ${command ?? ''} FAILED: ${(e as Error).message}`);
  process.exit(1);
}
