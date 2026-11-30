/**
 * `npm run series:check -- --state GA` verifies a series and writes its tables under output/<state>/tables/.
 * `npm run series:build -- --state GA [--only swing,metro_swing] [--pair 2020P,2024P] [--metro arc11]
 * [--labels outside_metro]` draws images
 * as SVG and PNG under output/<state>/<type>/. Nothing is drawn unless the statewide checks pass.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildImages, IMAGE_TYPES, type ImageType, type StatewideLabels } from './build.ts';
import { assertVerified, verifySeries } from './check.ts';
import { loadSeries, type Series } from './load.ts';
import { pngRenderer } from './render/png.ts';
import { buildTables } from './tables.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const USAGE = 'usage: node pipeline/series/cli.ts <check|build> --state XX [--only type,type] [--pair earlier,later] [--metro id] [--labels all|outside_metro]';

function options(args: string[], allowed: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]!.replace(/^--/, '');
    const value = args[i + 1];
    if (!args[i]!.startsWith('--') || !allowed.includes(name)) throw new Error(`Unknown option "${args[i]}". ${USAGE}`);
    if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`);
    out[name] = value;
  }
  return out;
}

function check(series: Series): void {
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
}

async function build(series: Series, o: Record<string, string>): Promise<void> {
  assertVerified(verifySeries(series));
  const only = o.only?.split(',') as ImageType[] | undefined;
  for (const t of only ?? []) if (!IMAGE_TYPES.includes(t)) throw new Error(`Unknown image type "${t}"; one of ${IMAGE_TYPES.join(', ')}`);
  let pairs: [string, string][] | undefined;
  if (o.pair !== undefined) {
    const [from, to] = o.pair.split(',');
    const known = series.config.pairs.find((p) => p[0] === from && p[1] === to);
    if (known === undefined) throw new Error(`"${o.pair}" is not a configured pair: ${series.config.pairs.map((p) => p.join(',')).join(' ')}`);
    pairs = [known];
  }
  if (o.labels !== undefined && o.labels !== 'all' && o.labels !== 'outside_metro') throw new Error('--labels is "all" or "outside_metro"');
  const images = await buildImages(root, series, { only, pairs, metro: o.metro, labels: o.labels as StatewideLabels | undefined });
  const png = await pngRenderer();
  try {
    for (const image of images) {
      const dir = join(root, 'output', series.config.slug, image.type);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${image.name}.svg`), image.svg);
      writeFileSync(join(dir, `${image.name}.png`), await png.render(image.svg));
      console.log(`output/${series.config.slug}/${image.type}/${image.name}.svg and .png`);
    }
  } finally {
    await png.close();
  }
  console.log(`Wrote ${images.length} images`);
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command !== 'check' && command !== 'build') throw new Error(USAGE);
  const o = options(args, command === 'check' ? ['state'] : ['state', 'only', 'pair', 'metro', 'labels']);
  if (o.state === undefined) throw new Error(USAGE);
  const series = loadSeries(root, o.state);
  if (command === 'check') check(series);
  else await build(series, o);
} catch (e) {
  console.error(`series ${command ?? ''} FAILED: ${(e as Error).message}`);
  process.exit(1);
}
