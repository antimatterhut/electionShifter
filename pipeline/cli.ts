import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCensus, fetchCensusCtCousub } from './fetch/census.ts';
import { fetchMedsl, fetchTonmcg, ingestMedslCounty } from './fetch/medsl.ts';
import { latestSnapshot } from './lib/snapshot.ts';
import { fetchMedslPrecinct, MEDSL_PRECINCT_SOURCE_ID, writePrecinctRaceMap } from './fetch/medsl-precinct.ts';
import { fetchPushbuild, PUSHBUILD_STATES } from './fetch/pushbuild.ts';
import { fetchMedslTown } from './fetch/medsl-town.ts';
import { fetchAkDoe, fetchCensusSldl, fetchPushbuildAk } from './fetch/alaska.ts';
import { fetchTlc } from './fetch/tlc.ts';
import { fetchState, STATE_SOURCES } from './fetch/states-2026.ts';
import { fetchCensus500k, fetchOmb } from './fetch/census-extra.ts';
import { fetchFec } from './fetch/fec.ts';
import { fetchGaSos } from './fetch/ga-sos.ts';
import { fetchAcs } from './fetch/acs.ts';
import { buildAll, verifyBuild, writeAll, writeReference } from './build.ts';
import { parseRefreshArgs, refresh, CHANGELOG } from './refresh.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const rawRoot = join(root, 'data/raw');

const cmd = process.argv[2];
const date = process.argv[3] ?? new Date().toISOString().slice(0, 10);
if (cmd === 'refresh') {
  try {
    const result = await refresh(root, parseRefreshArgs(process.argv.slice(3)));
    if (result.changed) {
      console.log(result.report);
      console.log(`New snapshot: ${result.snapshot}\nReport added to ${CHANGELOG}. Review it, run npm test, then commit (docs/REFRESH.md).`);
    } else console.log(result.message);
  } catch (e) {
    console.error(`refresh FAILED: ${(e as Error).message}`);
    process.exit(1);
  }
} else if (cmd === 'fetch-census') {
  console.log('Wrote snapshot', await fetchCensus(rawRoot, date));
} else if (cmd === 'fetch-pushbuild') {
  console.log('Wrote snapshot', await fetchPushbuild(rawRoot, date, process.argv[4], process.argv[5]?.split(',') ?? PUSHBUILD_STATES));
} else if (cmd === 'fetch-census-500k') {
  console.log('Wrote snapshot', await fetchCensus500k(rawRoot, date));
} else if (cmd === 'fetch-omb') {
  console.log('Wrote snapshot', await fetchOmb(rawRoot, date));
} else if (cmd === 'fetch-fec') {
  console.log('Wrote snapshot', await fetchFec(rawRoot, date));
} else if (cmd === 'fetch-ga-sos') {
  console.log('Wrote snapshot', await fetchGaSos(rawRoot, date));
} else if (cmd === 'fetch-acs') {
  const envFile = join(root, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  console.log('Wrote snapshot', await fetchAcs(rawRoot, date, process.argv[4] ?? '13', process.env.CENSUS_API_KEY));
} else if (cmd === 'fetch-census-ct') {
  console.log('Wrote snapshot', await fetchCensusCtCousub(rawRoot, date));
} else if (cmd === 'fetch-medsl-town') {
  console.log('Wrote snapshot', await fetchMedslTown(rawRoot, date, process.argv[4]));
} else if (cmd === 'fetch-census-sldl') {
  console.log('Wrote snapshot', await fetchCensusSldl(rawRoot, date));
} else if (cmd === 'fetch-ak-doe') {
  const year = process.argv[4];
  if (year !== '2024' && year !== '2026') throw new Error('usage: fetch-ak-doe YYYY-MM-DD 2024|2026');
  console.log('Wrote snapshot', await fetchAkDoe(rawRoot, date, year));
} else if (cmd === 'fetch-pushbuild-ak') {
  console.log('Wrote snapshot', await fetchPushbuildAk(rawRoot, date, process.argv[4]));
} else if (cmd === 'fetch-state') {
  // One source id, or every state source when none is given.
  for (const id of process.argv[4] === undefined ? Object.keys(STATE_SOURCES) : [process.argv[4]]) console.log('Wrote snapshot', await fetchState(rawRoot, date, id));
} else if (cmd === 'fetch-tlc') {
  console.log('Wrote snapshot', await fetchTlc(rawRoot, date));
} else if (cmd === 'fetch-medsl') {
  console.log('Wrote snapshot', await fetchMedsl(rawRoot, date, process.argv[4]));
} else if (cmd === 'ingest-medsl-county') {
  console.log('Wrote snapshot', ingestMedslCounty(rawRoot, date, process.argv[4] ?? join(root, 'data/inbox')));
} else if (cmd === 'fetch-tonmcg') {
  console.log('Wrote snapshot', await fetchTonmcg(rawRoot, date, process.argv[4]));
} else if (cmd === 'fetch-medsl-precinct') {
  console.log('Wrote snapshot', await fetchMedslPrecinct(rawRoot, date, process.argv[4], process.argv[5]?.split(',')));
} else if (cmd === 'map-medsl-precinct') {
  console.log('Wrote', writePrecinctRaceMap(join(root, 'data/overrides/race_map.csv'), latestSnapshot(rawRoot, MEDSL_PRECINCT_SOURCE_ID)), 'race_map rows');
} else if (cmd === 'fill-reference') {
  console.log('Wrote', writeReference(root));
} else if (cmd === 'build') {
  const files = await buildAll(root);
  writeAll(root, files);
  console.log(`Built ${files.size} files`);
} else if (cmd === 'verify') {
  const problems = await verifyBuild(root);
  if (problems.length > 0) {
    console.error(`verify FAILED:\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log('verify OK: rebuilt output is byte-identical to the committed output');
} else {
  console.error(
    'usage: node pipeline/cli.ts <refresh --source <id> [--state XX]|fetch-census|fetch-census-ct|fetch-census-sldl|fetch-ak-doe YYYY-MM-DD 2024|2026|fetch-pushbuild-ak|fetch-pushbuild|fetch-state [YYYY-MM-DD] [source_id]|fetch-tlc|fetch-medsl [YYYY-MM-DD] [sha] | ingest-medsl-county [YYYY-MM-DD] [inbox-dir] | fetch-tonmcg [YYYY-MM-DD] [sha] | fetch-medsl-town [YYYY-MM-DD] [sha] | fetch-medsl-precinct [YYYY-MM-DD] [sha] [ST,ST] | map-medsl-precinct | fill-reference | build | verify | fetch-census-500k|fetch-omb|fetch-fec|fetch-ga-sos [YYYY-MM-DD] | fetch-acs [YYYY-MM-DD] [state-fips]>',
  );
  process.exit(1);
}
