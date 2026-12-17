import { ReferenceBot } from '../../../application/ReferenceBot';
import { createRng, forwardOf, pointInPolygon, rightOf, wrapAngle, type Vec2 } from '../../../domain/math/vec';
import { RaceSimulation, ticksToMs } from '../../../domain/race/RaceSimulation';
import { buildCorridor } from '../../../domain/track/Corridor';
import type { BoostPad, Building, Gate, Medals, Ramp, Road, TrackData } from '../../../domain/track/TrackData';
import { TrackWorld } from '../../../domain/track/TrackWorld';
import type { OsmData, OsmWay } from './OsmParser';

export interface LatLon {
  lat: number;
  lon: number;
}

export interface OsmTrackOptions {
  id: string;
  name: string;
  subtitle: string;
  /** Projection origin; defaults to the centre of the map bounds. */
  origin?: LatLon;
  /** Route through these points, in order (snapped to the nearest street). */
  waypoints?: LatLon[];
  /** Target length of an automatically generated route, in meters. */
  targetLength?: number;
  seed?: number;
}

/** Sidewalk width included in the drivable corridor (Athens sidewalks are narrow). */
const SIDEWALK = 1.6;

const DRIVABLE = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
  'living_street', 'service', 'road', 'pedestrian',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
]);

const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

/** Typical carriageway widths by road class (meters), used when OSM has no width tag. */
const DEFAULT_WIDTH: Record<string, number> = {
  motorway: 14, trunk: 13, primary: 12, secondary: 10.5, tertiary: 8.5, unclassified: 7,
  residential: 6.5, living_street: 5, service: 4.5, road: 6.5, pedestrian: 6,
};

function isDrivable(w: OsmWay): boolean {
  const h = w.tags.highway;
  if (!h || !DRIVABLE.has(h)) return false;
  if (w.tags.area === 'yes') return false;
  if (h === 'service' && ['parking_aisle', 'driveway', 'drive-through'].includes(w.tags.service ?? '')) return false;
  return true;
}

export function roadWidth(tags: Record<string, string>): number {
  const explicit = parseFloat(tags.width ?? '');
  if (explicit > 2 && explicit < 40) return explicit;
  const lanes = parseInt(tags.lanes ?? '', 10);
  if (lanes > 0 && lanes < 10) return Math.max(4, lanes * 3.2 + (tags.oneway === 'yes' ? 0.6 : 0));
  const base = (tags.highway ?? 'residential').replace('_link', '');
  return DEFAULT_WIDTH[base] ?? 6.5;
}

/** Stable small hash (FNV-1a) for deterministic per-object variation. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildingHeight(w: OsmWay): number {
  const t = w.tags;
  const h = parseFloat(t.height ?? '');
  if (h > 2 && h < 300) return h;
  const levels = parseFloat(t['building:levels'] ?? '');
  if (levels > 0 && levels < 80) return levels * 3.1 + 1.2;
  const kind = t.building;
  if (['garage', 'garages', 'shed', 'kiosk', 'roof', 'carport'].includes(kind)) return 3;
  if (['house', 'detached', 'bungalow'].includes(kind)) return 3.6 + (hash(w.id) % 2) * 3.1;
  // Athens default: a polykatoikia of 3–6 floors.
  return 3.6 + (2 + (hash(w.id) % 4)) * 3.1;
}

interface GraphEdge {
  to: string;
  len: number;
  width: number;
  major: boolean;
}

interface GraphNode {
  id: string;
  p: Vec2;
  edges: GraphEdge[];
}

/**
 * Turns OpenStreetMap data into a playable TrackData:
 * real streets with real widths, real building footprints, a route through
 * the street graph with barriers, checkpoints, ramps and turbo pads, and
 * medal times calibrated by the reference bot.
 */
export function buildTrackFromOsm(osm: OsmData, opt: OsmTrackOptions): TrackData {
  const b = osm.bounds;
  const origin =
    opt.origin ?? (b ? { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2 } : averageNode(osm));
  const kx = Math.cos((origin.lat * Math.PI) / 180) * 111320;
  const kz = 110540;
  // x = east, z = south (keeps the map un-mirrored in a Y-up right-handed world).
  const project = (lat: number, lon: number): Vec2 => ({ x: (lon - origin.lon) * kx, z: -(lat - origin.lat) * kz });

  // ---------------------------------------------------------------- roads & street graph
  const roads: Road[] = [];
  const graph = new Map<string, GraphNode>();
  const node = (id: string): GraphNode | undefined => {
    let g = graph.get(id);
    if (!g) {
      const n = osm.nodes.get(id);
      if (!n) return undefined;
      g = { id, p: project(n.lat, n.lon), edges: [] };
      graph.set(id, g);
    }
    return g;
  };

  for (const w of osm.ways) {
    if (!isDrivable(w)) continue;
    const width = roadWidth(w.tags);
    const major = MAJOR.has((w.tags.highway ?? '').replace('_link', ''));
    const pts: Vec2[] = [];
    let prev: GraphNode | undefined;
    for (const ref of w.refs) {
      const g = node(ref);
      if (!g) continue;
      pts.push(g.p);
      if (prev) {
        const len = Math.hypot(g.p.x - prev.p.x, g.p.z - prev.p.z);
        // Game rule: one-way streets are drivable both ways (it's a race, not a driving test).
        prev.edges.push({ to: g.id, len, width, major });
        g.edges.push({ to: prev.id, len, width, major });
      }
      prev = g;
    }
    if (pts.length >= 2) roads.push({ points: pts, width, major });
  }

  // ---------------------------------------------------------------- bounds
  const bounds = b
    ? (() => {
        const p0 = project(b.maxLat, b.minLon);
        const p1 = project(b.minLat, b.maxLon);
        return { minX: p0.x, maxX: p1.x, minZ: p0.z, maxZ: p1.z };
      })()
    : extents([...graph.values()].map((g) => g.p), 50);
  const inside = (p: Vec2, margin: number) =>
    p.x > bounds.minX + margin && p.x < bounds.maxX - margin && p.z > bounds.minZ + margin && p.z < bounds.maxZ - margin;

  // ---------------------------------------------------------------- route
  const rng = createRng(opt.seed ?? 6595);
  const routeIds = opt.waypoints?.length
    ? routeThroughWaypoints(graph, opt.waypoints.map((w) => project(w.lat, w.lon)))
    : autoRoute(graph, rng, opt.targetLength ?? 1300, inside);
  if (routeIds.length < 2) throw new Error('Could not find a route on this map');

  const rawPts = routeIds.map((id) => graph.get(id)!.p);
  const rawWidths = routeIds.slice(0, -1).map((id, i) => graph.get(id)!.edges.find((e) => e.to === routeIds[i + 1])?.width ?? 6.5);
  const keep = simplify(rawPts, 0.8);
  const route = keep.map((i) => rawPts[i]);
  const widths = keep.slice(0, -1).map((i, k) => Math.min(...rawWidths.slice(i, keep[k + 1])));
  const halfWidths = widths.map((w) => w / 2 + SIDEWALK);

  // Cumulative distances along the route.
  const cum = [0];
  for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + dist(route[i - 1], route[i]));
  const total = cum[cum.length - 1];
  const at = (d: number) => pointAt(route, cum, d);

  // ---------------------------------------------------------------- buildings
  // Samples of every carriageway (and the route's full width), bucketed in a grid.
  const CELL = 20;
  const samples = new Map<string, Vec2[]>();
  const addSample = (p: Vec2) => {
    const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
    let list = samples.get(k);
    if (!list) samples.set(k, (list = []));
    list.push(p);
  };
  for (const r of roads) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const c = r.points[i + 1];
      const l = dist(a, c);
      for (let t = 0; t <= l; t += 3) addSample({ x: a.x + ((c.x - a.x) * t) / l, z: a.z + ((c.z - a.z) * t) / l });
    }
  }
  for (let d = 0; d <= total; d += 2) {
    const { p, seg } = at(d);
    const hw = widths[seg] / 2 - 0.6;
    const r = rightOf(headingOf(route, seg));
    addSample({ x: p.x + r.x * hw, z: p.z + r.z * hw });
    addSample({ x: p.x - r.x * hw, z: p.z - r.z * hw });
  }
  const samplesIn = (e: { minX: number; maxX: number; minZ: number; maxZ: number }) => {
    const out: Vec2[] = [];
    for (let cx = Math.floor(e.minX / CELL); cx <= Math.floor(e.maxX / CELL); cx++) {
      for (let cz = Math.floor(e.minZ / CELL); cz <= Math.floor(e.maxZ / CELL); cz++) {
        const list = samples.get(`${cx},${cz}`);
        if (list) out.push(...list);
      }
    }
    return out;
  };
  const buildings: Building[] = [];
  for (const w of osm.ways) {
    if (!w.tags.building || w.refs.length < 4) continue;
    const fp: Vec2[] = [];
    for (const ref of w.refs) {
      const n = osm.nodes.get(ref);
      if (n) fp.push(project(n.lat, n.lon));
    }
    if (fp.length > 2 && dist(fp[0], fp[fp.length - 1]) < 0.01) fp.pop();
    if (fp.length < 3 || Math.abs(area(fp)) < 8) continue;
    const ext = extents(fp, 0);
    // Mapping errors sometimes put a building over a street: never let one block the road.
    const blocksRoad = samplesIn(ext).some(
      (s) => s.x > ext.minX && s.x < ext.maxX && s.z > ext.minZ && s.z < ext.maxZ && pointInPolygon(s, fp),
    );
    if (blocksRoad) continue;
    buildings.push({ footprint: fp.map(round), height: buildingHeight(w), style: hash(w.id) % 6 });
  }

  // ---------------------------------------------------------------- gates
  const startDist = Math.min(14, total * 0.05);
  const runoff = Math.min(45, total * 0.06);
  const finishDist = total - runoff;
  const nCheckpoints = Math.max(3, Math.min(8, Math.round(total / 230)));
  const gateAt = (d: number): Gate => {
    const { p, seg } = at(d);
    const r = rightOf(headingOf(route, seg));
    const h = halfWidths[seg] + 0.5;
    return { a: round({ x: p.x - r.x * h, z: p.z - r.z * h }), b: round({ x: p.x + r.x * h, z: p.z + r.z * h }) };
  };
  const gateDists: number[] = [];
  for (let k = 1; k <= nCheckpoints; k++) {
    let d = startDist + ((finishDist - startDist) * k) / (nCheckpoints + 1);
    d = awayFromCorners(route, cum, d, 10);
    gateDists.push(d);
  }
  gateDists.push(finishDist);
  const gates = gateDists.map(gateAt);

  // ---------------------------------------------------------------- ramps & turbo pads on straights
  const ramps: Ramp[] = [];
  const boostPads: BoostPad[] = [];
  const nearGate = (d: number, r: number) => gateDists.some((g) => Math.abs(g - d) < r) || d < startDist + 30 || d > finishDist - 20;
  const straights = findStraights(route, cum).sort((a, b) => b.length - a.length);
  let kickers = 0;
  let bumps = 0;
  for (const s of straights) {
    const w = Math.min(...widths.slice(s.fromSeg, s.toSeg + 1));
    const heading = headingOf(route, s.fromSeg);
    if (s.length >= 170 && w >= 5 && kickers < 3) {
      const kd = s.start + 70;
      const pd = s.start + 30;
      if (!nearGate(kd, 25) && !nearGate(pd, 12)) {
        ramps.push({ kind: 'kicker', center: round(at(kd).p), heading, length: 15, width: Math.min(w - 0.4, 8), height: s.length > 230 ? 2.8 : 2.3 });
        boostPads.push({ center: round(at(pd).p), heading, length: 8, width: Math.min(w - 0.6, 6) });
        kickers++;
        continue;
      }
    }
    if (s.length >= 80 && bumps < 4) {
      const bd = s.start + s.length / 2;
      if (!nearGate(bd, 18)) {
        ramps.push({ kind: 'bump', center: round(at(bd).p), heading, length: 11, width: w + 1, height: 1.2 });
        bumps++;
      }
    }
    if (s.length >= 120 && boostPads.length < 5) {
      const pd = s.start + 15;
      if (!nearGate(pd, 12) && !ramps.some((r) => dist(r.center, at(pd).p) < 25)) {
        boostPads.push({ center: round(at(pd).p), heading, length: 8, width: Math.min(w - 0.6, 6) });
      }
    }
  }

  // ---------------------------------------------------------------- trees
  const trees: Vec2[] = [];
  for (const n of osm.nodes.values()) if (n.tags.natural === 'tree') trees.push(round(project(n.lat, n.lon)));
  for (let d = 5; d < total; d += 13) {
    if (rng() < 0.45) continue;
    const { p, seg } = at(d);
    const r = rightOf(headingOf(route, seg));
    const side = rng() < 0.5 ? 1 : -1;
    const o = halfWidths[seg] + 1;
    trees.push(round({ x: p.x + r.x * o * side, z: p.z + r.z * o * side }));
  }

  const first = headingOf(route, 0);
  const f = forwardOf(first);
  const data: TrackData = {
    id: opt.id,
    name: opt.name,
    subtitle: opt.subtitle,
    start: { pos: round({ x: route[0].x + f.x * startDist, z: route[0].z + f.z * startDist }), heading: first },
    route: route.map(round),
    gates,
    roads: roads.map((r) => ({ ...r, points: r.points.map(round) })),
    buildings,
    ramps,
    boostPads,
    barriers: buildCorridor(route, halfWidths).map((w) => ({ a: round(w.a), b: round(w.b) })),
    trees,
    bounds,
    medals: { author: 0, gold: 0, silver: 0, bronze: 0 },
  };
  data.medals = calibrateMedals(data, total);
  return data;
}

// ------------------------------------------------------------------ medals

function calibrateMedals(data: TrackData, length: number): Medals {
  let best = Infinity;
  for (const skill of [1, 1.15]) {
    const sim = new RaceSimulation(new TrackWorld(data));
    const bot = new ReferenceBot(data.route, skill);
    for (let i = 0; i < 120 * 240 && !sim.finished; i++) sim.step(bot.command(sim));
    if (sim.finished) best = Math.min(best, ticksToMs(sim.tick));
  }
  if (!Number.isFinite(best)) best = Math.round((length / 26) * 1000);
  const r = (x: number) => Math.round(x / 100) * 100;
  return { author: r(best * 0.96), gold: r(best * 1.04), silver: r(best * 1.17), bronze: r(best * 1.38) };
}

// ------------------------------------------------------------------ routing

function routeThroughWaypoints(graph: Map<string, GraphNode>, points: Vec2[]): string[] {
  const nodes = [...graph.values()].filter((n) => n.edges.length > 0);
  const snap = (p: Vec2) => nodes.reduce((a, n) => (dist(n.p, p) < dist(a.p, p) ? n : a)).id;
  const ids = points.map(snap);
  const out: string[] = [];
  for (let i = 0; i < ids.length - 1; i++) {
    const path = dijkstra(graph, ids[i], ids[i + 1]);
    if (!path.length) throw new Error(`No street connection between waypoint ${i + 1} and ${i + 2}`);
    out.push(...(out.length ? path.slice(1) : path));
  }
  return out;
}

function dijkstra(graph: Map<string, GraphNode>, from: string, to: string): string[] {
  const d = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, string>();
  const open = new Set([from]);
  while (open.size) {
    let cur = '';
    let best = Infinity;
    for (const id of open) if ((d.get(id) ?? Infinity) < best) (best = d.get(id)!), (cur = id);
    open.delete(cur);
    if (cur === to) break;
    for (const e of graph.get(cur)!.edges) {
      // Prefer wider streets a little.
      const cost = best + e.len * (e.width < 5 ? 1.6 : 1);
      if (cost < (d.get(e.to) ?? Infinity)) {
        d.set(e.to, cost);
        prev.set(e.to, cur);
        open.add(e.to);
      }
    }
  }
  if (!d.has(to)) return [];
  const path = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0])!);
  return path;
}

interface Leg {
  ids: string[]; // from intersection to intersection, inclusive
  len: number;
  width: number;
}

/** Collapses the node graph into intersection-to-intersection legs. */
function legsFrom(graph: Map<string, GraphNode>, start: string): Leg[] {
  const legs: Leg[] = [];
  const s = graph.get(start)!;
  for (const e of s.edges) {
    const ids = [start, e.to];
    let len = e.len;
    let width = e.width;
    let prev = start;
    let cur = graph.get(e.to)!;
    while (cur.edges.length === 2) {
      const next = cur.edges.find((x) => x.to !== prev);
      if (!next || ids.includes(next.to)) break;
      len += next.len;
      width = Math.min(width, next.width);
      prev = cur.id;
      cur = graph.get(next.to)!;
      ids.push(cur.id);
    }
    legs.push({ ids, len, width });
  }
  return legs;
}

/**
 * Random walks over intersections, scored for a good race:
 * close to the target length, a healthy number of corners, wide enough streets,
 * inside the map, and never running alongside itself (barriers would overlap).
 */
function autoRoute(
  graph: Map<string, GraphNode>,
  rng: () => number,
  target: number,
  inside: (p: Vec2, margin: number) => boolean,
): string[] {
  const nodes = [...graph.values()].filter((n) => n.edges.length >= 3 && inside(n.p, 80));
  if (!nodes.length) return [];
  const centre = nodes.reduce((a, n) => ({ x: a.x + n.p.x / nodes.length, z: a.z + n.p.z / nodes.length }), { x: 0, z: 0 });
  const starts = [...nodes].sort((a, b) => dist(a.p, centre) - dist(b.p, centre)).slice(0, 25);

  let best: string[] = [];
  let bestScore = -Infinity;
  for (let attempt = 0; attempt < 400; attempt++) {
    const start = starts[Math.floor(rng() * starts.length)];
    const ids = [start.id];
    const visited = new Set([start.id]);
    let len = 0;
    let turns = 0;
    let heading: number | null = null;
    let ok = true;
    while (len < target) {
      const cur = ids[ids.length - 1];
      const options = legsFrom(graph, cur).filter(
        (l) => l.width >= 4.5 && !l.ids.slice(1).some((id) => visited.has(id)) && l.ids.every((id) => inside(graph.get(id)!.p, 40)),
      );
      if (!options.length) {
        ok = false;
        break;
      }
      const weighted = options.map((l) => {
        const a = graph.get(l.ids[0])!.p;
        const b = graph.get(l.ids[1])!.p;
        const h = Math.atan2(b.x - a.x, b.z - a.z);
        const turn = heading === null ? 0 : Math.abs(wrapAngle(h - heading));
        let w = 1 + l.width / 6 + Math.min(l.len, 200) / 100;
        if (turn > 2.4) w *= 0.05; // no hairpins
        else if (turn > 0.4) w *= 1.3; // corners are fun
        return { l, w, turn };
      });
      const sum = weighted.reduce((a, o) => a + o.w, 0);
      let pick = rng() * sum;
      const choice = weighted.find((o) => (pick -= o.w) <= 0) ?? weighted[0];
      if (choice.turn > 0.4) turns++;
      for (const id of choice.l.ids.slice(1)) {
        ids.push(id);
        visited.add(id);
      }
      len += choice.l.len;
      const lastA = graph.get(ids[ids.length - 2])!.p;
      const lastB = graph.get(ids[ids.length - 1])!.p;
      heading = Math.atan2(lastB.x - lastA.x, lastB.z - lastA.z);
    }
    if (!ok && len < target * 0.6) continue;
    const pts = ids.map((id) => graph.get(id)!.p);
    if (selfProximity(pts) < 18) continue;
    const score = -Math.abs(len - target) / 100 - Math.abs(turns - 8) * 0.6;
    if (score > bestScore) {
      bestScore = score;
      best = ids;
    }
  }
  return best;
}

/** Smallest distance between two non-neighbouring parts of the route. */
function selfProximity(pts: Vec2[]): number {
  const samples: { p: Vec2; d: number }[] = [];
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = dist(pts[i], pts[i + 1]);
    for (let t = 0; t < l; t += 4) {
      samples.push({ p: { x: pts[i].x + ((pts[i + 1].x - pts[i].x) * t) / l, z: pts[i].z + ((pts[i + 1].z - pts[i].z) * t) / l }, d: acc + t });
    }
    acc += l;
  }
  let min = Infinity;
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      if (samples[j].d - samples[i].d < 60) continue;
      const d = dist(samples[i].p, samples[j].p);
      if (d < min) min = d;
    }
  }
  return min;
}

// ------------------------------------------------------------------ geometry helpers

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100 });
const headingOf = (route: Vec2[], seg: number) =>
  Math.atan2(route[seg + 1].x - route[seg].x, route[seg + 1].z - route[seg].z);

function area(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j].x + poly[i].x) * (poly[j].z - poly[i].z);
  return a / 2;
}

function extents(pts: Vec2[], margin: number) {
  const xs = pts.map((p) => p.x);
  const zs = pts.map((p) => p.z);
  return {
    minX: Math.min(...xs) - margin,
    maxX: Math.max(...xs) + margin,
    minZ: Math.min(...zs) - margin,
    maxZ: Math.max(...zs) + margin,
  };
}

function averageNode(osm: OsmData): LatLon {
  let lat = 0;
  let lon = 0;
  for (const n of osm.nodes.values()) {
    lat += n.lat;
    lon += n.lon;
  }
  return { lat: lat / osm.nodes.size, lon: lon / osm.nodes.size };
}

function pointAt(route: Vec2[], cum: number[], d: number): { p: Vec2; seg: number } {
  let seg = 0;
  while (seg < route.length - 2 && cum[seg + 1] < d) seg++;
  const l = cum[seg + 1] - cum[seg];
  const t = l > 0 ? Math.max(0, Math.min(1, (d - cum[seg]) / l)) : 0;
  return {
    p: { x: route[seg].x + (route[seg + 1].x - route[seg].x) * t, z: route[seg].z + (route[seg + 1].z - route[seg].z) * t },
    seg,
  };
}

/** Douglas–Peucker simplification; returns the indices of the points kept. */
function simplify(pts: Vec2[], tol: number): number[] {
  const keep = new Set([0, pts.length - 1]);
  const rec = (a: number, b: number) => {
    let maxD = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToLine(pts[i], pts[a], pts[b]);
      if (d > maxD) (maxD = d), (idx = i);
    }
    if (maxD > tol && idx > 0) {
      keep.add(idx);
      rec(a, idx);
      rec(idx, b);
    }
  };
  rec(0, pts.length - 1);
  return [...keep].sort((x, y) => x - y);
}

function distToLine(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l = Math.hypot(dx, dz);
  if (l < 1e-9) return dist(p, a);
  return Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) / l;
}

/** Moves a distance along the route forward until it is at least `clear` meters from any corner. */
function awayFromCorners(route: Vec2[], cum: number[], d: number, clear: number): number {
  for (let i = 1; i < route.length - 1; i++) {
    const turn = Math.abs(wrapAngle(headingOf(route, i) - headingOf(route, i - 1)));
    if (turn > 0.35 && Math.abs(cum[i] - d) < clear) return cum[i] + clear;
  }
  return d;
}

/** Runs of route where the direction stays within a few degrees. */
function findStraights(route: Vec2[], cum: number[]) {
  const out: { start: number; length: number; fromSeg: number; toSeg: number }[] = [];
  let from = 0;
  for (let i = 1; i <= route.length - 1; i++) {
    const end = i === route.length - 1;
    const turn = end ? 0 : Math.abs(wrapAngle(headingOf(route, i) - headingOf(route, from)));
    if (end || turn > 0.1) {
      out.push({ start: cum[from], length: cum[i] - cum[from], fromSeg: from, toSeg: i - 1 });
      from = i;
    }
  }
  return out;
}
