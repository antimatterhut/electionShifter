/**
 * County geometry for a state, projected with a conic equal-area projection centered on whatever is drawn (so no
 * state is tilted), with the outlines and the projected rings that label placement needs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { geoBounds, geoConicEqualArea, geoPath, type GeoProjection } from 'd3-geo';
import mapshaper from 'mapshaper';
import { feature, merge } from 'topojson-client';
import { CENSUS_500K_FILE, CENSUS_500K_SOURCE_ID } from '../../fetch/census-extra.ts';
import { verifySnapshot } from '../../lib/hash.ts';
import { latestSnapshot } from '../../lib/snapshot.ts';
import type { Point, Ring } from './geometry.ts';

export interface StateGeometry {
  /* TopoJSON from mapshaper, with one object, `counties`, whose geometry ids are county FIPS codes. */
  topo: any;
}

export async function stateGeometry(root: string, stateFips: string, counties: readonly string[]): Promise<StateGeometry> {
  const dir = latestSnapshot(join(root, 'data/raw'), CENSUS_500K_SOURCE_ID);
  const problems = verifySnapshot(dir);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  if (!/^\d{2}$/.test(stateFips)) throw new Error(`Bad state FIPS "${stateFips}"`);
  const out = await mapshaper.applyCommands(
    `-i in.zip -rename-layers counties -filter 'STATEFP=="${stateFips}"' -filter-fields GEOID -sort GEOID -o out.json format=topojson id-field=GEOID`,
    { 'in.zip': readFileSync(join(dir, CENSUS_500K_FILE)) },
  );
  const topo = JSON.parse(String(out['out.json']));
  const ids = (topo.objects.counties.geometries as { id: string }[]).map((g) => String(g.id)).sort();
  if (ids.join() !== [...counties].sort().join()) throw new Error(`The county boundaries of state ${stateFips} do not match the unit list`);
  return { topo };
}

export interface Shape {
  fips: string;
  d: string;
  /** Projected polygon rings, outer and holes. */
  rings: Ring[];
}

export interface ProjectedMap {
  shapes: Shape[];
  /** Outline of everything drawn. */
  outline: string;
  /** Outline of a group of the drawn counties. */
  regionOutline(fips: readonly string[]): string;
  /** Height used by the map inside its box. */
  height: number;
}

type Geometry = { id: string; type: string; arcs: unknown };

function projectionFor(fc: GeoJSON.FeatureCollection): GeoProjection {
  const [[west, south], [east, north]] = geoBounds(fc);
  const sixth = (north - south) / 6;
  return geoConicEqualArea()
    .rotate([-(west + east) / 2, 0])
    .center([0, (south + north) / 2])
    .parallels([south + sixth, north - sixth]);
}

/**
 * Projects `only` (all counties when omitted) to fit a box of the given width and at most the given height. The map
 * takes the height its shape needs.
 */
export function projectMap(geo: StateGeometry, box: { x: number; y: number; width: number; maxHeight: number }, only?: readonly string[]): ProjectedMap {
  const wanted = only === undefined ? null : new Set(only);
  const geometries = (geo.topo.objects.counties.geometries as Geometry[]).filter((g) => wanted === null || wanted.has(String(g.id)));
  if (wanted !== null && geometries.length !== wanted.size) throw new Error('Some counties have no boundary');
  const collection = { type: 'GeometryCollection', geometries };
  const fc = feature(geo.topo, collection as never) as unknown as GeoJSON.FeatureCollection;
  const merged = (ids: Geometry[]) => merge(geo.topo, ids as never) as GeoJSON.MultiPolygon;

  const projection = projectionFor(fc).fitSize([box.width, box.maxHeight], fc);
  const [[x0, y0], [x1, y1]] = geoPath(projection).bounds(fc);
  const [tx, ty] = projection.translate();
  projection.translate([tx + box.x - x0 + (box.width - (x1 - x0)) / 2, ty + box.y - y0]);
  const path = geoPath(projection).digits(2);

  const project = (ring: GeoJSON.Position[]): Ring => ring.map((p) => projection(p as [number, number]) as Point);
  const shapes = fc.features.map((f, i): Shape => {
    const g = f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    return { fips: String(geometries[i]!.id), d: path(f)!, rings: polygons.flatMap((p) => p.map(project)) };
  });
  return {
    shapes,
    outline: path(merged(geometries))!,
    regionOutline: (ids) => {
      const set = new Set(ids);
      const members = geometries.filter((g) => set.has(String(g.id)));
      if (members.length !== set.size) throw new Error('A region county is not on this map');
      return path(merged(members))!;
    },
    height: y1 - y0,
  };
}
