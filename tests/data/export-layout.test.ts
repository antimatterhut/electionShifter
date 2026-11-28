// The state-view PNG for every pair of races on the site: no line of text may land on another or on the map.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { raceLabel } from '../../src/domain/races.ts';
import { stateName, unitNoun } from '../../src/domain/states.ts';
import { shareUrl } from '../../src/domain/urlState.ts';
import { notComparable, scaleFor, defaultCandidate, type ViewSpec } from '../../src/domain/view.ts';
import { titleCase } from '../../src/domain/format.ts';
import type { MetricId, RaceFile, RaceMeta } from '../../src/domain/types.ts';
import { METRICS } from '../../src/ui/explain.ts';
import { MAP_BOX, buildExportSvg } from '../../src/ui/export.ts';
import { legendModel } from '../../src/ui/legend.ts';

const json = (p: string) => JSON.parse(readFileSync(`public/data/v1/${p}`, 'utf8'));
const manifest = json('manifest.json') as { races: RaceMeta[] };
const files = new Map(manifest.races.map((r) => [r.race_id, json(r.file) as RaceFile]));

interface Line {
  y: number;
  size: number;
  text: string;
}

/** The text lines of one named group of the export. */
function lines(svg: string, group: string): Line[] {
  const start = svg.indexOf(`<g id="${group}">`);
  if (start < 0) return [];
  const next = svg.indexOf('<g id="x-', start + 5);
  const part = svg.slice(start, next < 0 ? undefined : next);
  return [...part.matchAll(/<text x="[\d.]+" y="([\d.]+)" font-size="(\d+)"[^>]*>([^<]*)</g)].map((m) => ({ y: +m[1]!, size: +m[2]!, text: m[3]! }));
}

/** Baselines must be at least one font size apart. */
const overlapping = (l: Line[]) => l.filter((x, i) => i > 0 && x.y - l[i - 1]!.y < x.size);

/** Candidate change has the longest legend text; margin swing has the longest list of swatches. */
const METRICS_TO_DRAW: MetricId[] = ['margin_swing', 'candidate_change_pct'];

describe('PNG export layout', () => {
  it('keeps the title, races, legend and footer apart for every pair of races in every state', () => {
    const problems: string[] = [];
    let drawn = 0;
    for (const st of new Set(manifest.races.map((r) => r.state_po))) {
      const races = manifest.races.filter((r) => r.state_po === st);
      for (const A of races) {
        for (const B of races) {
          for (const metric of METRICS_TO_DRAW) {
            const a = files.get(A.race_id)!;
            const b = files.get(B.race_id)!;
            const spec: ViewSpec = { metric, basis: 'total', which: 'B', candA: null, candB: null };
            const blocked = notComparable(spec, a, b, raceLabel(A), raceLabel(B));
            const name = (r: RaceFile) => titleCase(r.candidates.find((c) => c.candidate_id === defaultCandidate(r))!.name);
            const legend =
              blocked === null
                ? legendModel(metric, scaleFor(metric, []), 'total', raceLabel(A), raceLabel(B), { a: name(a), b: name(b) }, unitNoun(st))
                : null;
            const source = (m: RaceMeta) => `${raceLabel(m)}: ${m.source_label} (${m.status}, as of ${m.as_of}).${m.method_note ? ' ' + m.method_note : ''}`;
            const verb = A.year === B.year ? 'voted differently' : 'shifted';
            const svg = buildExportSvg({
              title: `How ${stateName(st)} ${verb}: ${raceLabel(B)} vs. ${raceLabel(A)}`,
              subtitle: METRICS[metric].colors,
              statusText: 'UNOFFICIAL as of 2026-11-27',
              unofficial: true,
              mapMarkup: '',
              legend,
              blockedMessage: blocked,
              races: { a: raceLabel(A), b: raceLabel(B) },
              sources: [source(A), source(B)],
              url: shareUrl({ a: A.race_id, b: B.race_id, metric, basis: 'total', which: 'B', state: st, candA: null, candB: null, group: [], groupName: '', mode: null }),
            });
            drawn++;
            const at = `${A.race_id} -> ${B.race_id} ${metric}`;
            const title = lines(svg, 'x-title');
            const subtitle = lines(svg, 'x-subtitle');
            const header = [...title, ...subtitle];
            // Descenders reach about a quarter of the size below the baseline; the map starts at MAP_BOX.y.
            if (header.some((l) => l.y + l.size * 0.25 > MAP_BOX.y)) problems.push(`${at}: header runs into the map`);
            if (overlapping(header).length > 0) problems.push(`${at}: header lines overlap`);
            // Every word of the title is still there.
            if (title.map((l) => l.text).join(' ').replace(/\s+/g, '').length < `${raceLabel(A)}${raceLabel(B)}`.replace(/\s+/g, '').length) problems.push(`${at}: title cut`);
            const list = lines(svg, 'x-races');
            if (overlapping(list).length > 0) problems.push(`${at}: race lines overlap`);
            if (list.some((l) => l.y > 862)) problems.push(`${at}: races run into the footer`);
            const foot = lines(svg, 'x-footer');
            if (foot.some((l) => l.y > 997)) problems.push(`${at}: footer cut off`);
            if (overlapping(foot).length > 0) problems.push(`${at}: footer lines overlap`);
          }
        }
      }
    }
    expect(drawn).toBeGreaterThan(5000);
    expect([problems.length, problems.slice(0, 8)]).toEqual([0, []]);
  }, 60_000);
});
