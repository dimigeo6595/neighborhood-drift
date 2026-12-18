import { pointInPolygon, rightOf, wrapAngle, type Vec2 } from '../../../domain/math/vec';
import type { Barrier, Building, Obstacle, Prop, TrackData } from '../../../domain/track/TrackData';

/** Everything a scene script needs to place things relative to the real map and the route. */
export interface SceneContext {
  data: TrackData;
  /** lat/lon → local meters (x = east, z = south). */
  project: (lat: number, lon: number) => Vec2;
  rng: () => number;
  widths: number[];
  halfWidths: number[];
  /** Route segments that are pedestrian streets / square crossings. */
  pedSeg: boolean[];
  /** Cumulative distance at each route vertex. */
  cum: number[];
  gateDists: number[];
  startDist: number;
  finishDist: number;
  /** Street junctions (graph nodes with 3+ connections). */
  junctions: Vec2[];
  /** > 0: outside the racing corridor by that many meters; < 0: inside. */
  corridorClearance: (p: Vec2) => number;
}

/** Common car colours on Athenian streets: mostly white, silver, grey and black. */
const CAR_COLORS = [
  0xf2f2f2, 0xf2f2f2, 0xe8e8e8, 0xb9bec4, 0xb9bec4, 0x8d939a, 0x5b6168, 0x2a2d31, 0x1b1d20,
  0x9e1b1b, 0x1f3f7a, 0x2f5f8f, 0xc7b28c, 0x6b1d2a,
];

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

export function corridorClearance(route: Vec2[], hw: number[], p: Vec2): number {
  let best = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)) : 0;
    const d = Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t)) - hw[i];
    if (d < best) best = d;
  }
  return best;
}

/** Rectangle footprint centred on p, `len` along heading h, `wid` across. */
export function rectAt(p: Vec2, h: number, len: number, wid: number): Vec2[] {
  const fx = Math.sin(h);
  const fz = Math.cos(h);
  const rx = -fz;
  const rz = fx;
  const l = len / 2;
  const w = wid / 2;
  return [
    { x: p.x + fx * l + rx * w, z: p.z + fz * l + rz * w },
    { x: p.x + fx * l - rx * w, z: p.z + fz * l - rz * w },
    { x: p.x - fx * l - rx * w, z: p.z - fz * l - rz * w },
    { x: p.x - fx * l + rx * w, z: p.z - fz * l + rz * w },
  ];
}

function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Fast "is this point inside any building" lookup. */
class BuildingIndex {
  private readonly cells = new Map<string, Building[]>();
  constructor(buildings: Building[], private readonly cell = 20) {
    for (const b of buildings) {
      const xs = b.footprint.map((p) => p.x);
      const zs = b.footprint.map((p) => p.z);
      for (let cx = Math.floor(Math.min(...xs) / cell); cx <= Math.floor(Math.max(...xs) / cell); cx++) {
        for (let cz = Math.floor(Math.min(...zs) / cell); cz <= Math.floor(Math.max(...zs) / cell); cz++) {
          const k = `${cx},${cz}`;
          let l = this.cells.get(k);
          if (!l) this.cells.set(k, (l = []));
          l.push(b);
        }
      }
    }
  }
  inside(p: Vec2): boolean {
    const l = this.cells.get(`${Math.floor(p.x / this.cell)},${Math.floor(p.z / this.cell)}`);
    return !!l && l.some((b) => pointInPolygon(p, b.footprint));
  }
}

/**
 * Generic scenery for any real-world track, based on how Athenian neighbourhoods look:
 * a mix of flat-roofed polykatoikies and red-tiled houses, shop fronts on the main streets,
 * parked cars along the kerbs (half on the pavement in narrow streets), globe street lamps,
 * and utility poles with overhead wires.
 */
export function decorate(ctx: SceneContext): void {
  const { data } = ctx;
  const props: Prop[] = (data.props ??= []);
  const obstacles: Obstacle[] = (data.obstacles ??= []);
  const route = data.route;
  const rng = ctx.rng;

  // ---------------------------------------------------------------- buildings
  data.buildings.forEach((b, i) => {
    const hv = hash(i * 7919 + Math.round(b.footprint[0].x * 10));
    // A hip roof is laid over the convex hull, so only near-convex footprints qualify.
    const hullOk = isConvex(b.footprint) || polyArea(convexHull(b.footprint)) < polyArea(b.footprint) * 1.15;
    const low = b.height <= 10.9;
    b.roof = hullOk && hv % 100 < (low ? 40 : 10) ? 'tiled' : 'flat';
    b.facade = hv % 3 === 0 ? 1 : 0;
    const nearRoute = b.footprint.some((p) => ctx.corridorClearance(p) < 2.5);
    b.shop = nearRoute && (hv >> 8) % 100 < 55 && b.height > 6;
  });

  // ---------------------------------------------------------------- track limits: hide barriers along walls
  const index = new BuildingIndex(data.buildings);
  const pieces: Barrier[] = [];
  for (const w of data.barriers) {
    const len = dist(w.a, w.b);
    const n = Math.max(1, Math.ceil(len / 3));
    const nx = -(w.b.z - w.a.z) / (len || 1);
    const nz = (w.b.x - w.a.x) / (len || 1);
    for (let i = 0; i < n; i++) {
      const a = { x: w.a.x + ((w.b.x - w.a.x) * i) / n, z: w.a.z + ((w.b.z - w.a.z) * i) / n };
      const b = { x: w.a.x + ((w.b.x - w.a.x) * (i + 1)) / n, z: w.a.z + ((w.b.z - w.a.z) * (i + 1)) / n };
      const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      const behindWall =
        index.inside({ x: m.x + nx * 1.2, z: m.z + nz * 1.2 }) || index.inside({ x: m.x - nx * 1.2, z: m.z - nz * 1.2 });
      pieces.push({ a: round(a), b: round(b), ...(behindWall ? { hidden: true } : {}) });
    }
  }
  data.barriers = pieces;

  // ---------------------------------------------------------------- along the route
  /** Keep corners clear: a little before the apex and more on the exit, where cars run wide. */
  const turnNear = (d: number, before: number, after: number) => {
    for (let i = 1; i < route.length - 1; i++) {
      const h1 = heading(route[i - 1], route[i]);
      const h2 = heading(route[i], route[i + 1]);
      if (Math.abs(wrapAngle(h2 - h1)) > 0.3 && d > ctx.cum[i] - before && d < ctx.cum[i] + after) return true;
    }
    return false;
  };
  const featureNear = (p: Vec2, r: number) =>
    data.ramps.some((x) => dist(x.center, p) < r + x.length / 2) ||
    data.boostPads.some((x) => dist(x.center, p) < r) ||
    data.gates.some((g) => dist({ x: (g.a.x + g.b.x) / 2, z: (g.a.z + g.b.z) / 2 }, p) < r);

  const total = ctx.cum[ctx.cum.length - 1];
  let poleIndex = 0;
  for (let d = ctx.startDist + 20; d < total - 6; d += 5.7) {
    const { p, seg } = pointAt(route, ctx.cum, d);
    if (ctx.pedSeg[seg]) continue;
    const h = heading(route[seg], route[seg + 1]);
    const w = ctx.widths[seg];
    const r = rightOf(h);
    // One parking side per street direction, like the real one-way streets.
    const side = hash(Math.round(((h % Math.PI) + Math.PI) * 4)) % 2 ? 1 : -1;
    const lateral = w < 6.5 ? w / 2 - 0.3 : w / 2 - 1.0; // narrow streets: half on the pavement
    const c = { x: p.x + r.x * lateral * side, z: p.z + r.z * lateral * side };
    if (rng() > 0.82 || turnNear(d, 14, 32) || featureNear(c, 16) || ctx.junctions.some((j) => dist(j, c) < 9)) continue;
    const van = rng() < 0.1;
    const ch = h + (rng() < 0.15 ? Math.PI : 0);
    const len = van ? 4.9 : 4.0 + rng() * 0.6;
    const wid = van ? 2.0 : 1.75;
    props.push({ k: van ? 'van' : 'car', x: r2(c.x), z: r2(c.z), h: r3(ch), s: r2(len), c: CAR_COLORS[Math.floor(rng() * CAR_COLORS.length)] });
    obstacles.push({ footprint: rectAt(c, ch, len, wid).map(round), height: van ? 2.1 : 1.45 });
  }

  // Street lamps (globe) and utility poles with overhead wires, at the building line.
  for (let d = ctx.startDist; d < total; d += 21) {
    const { p, seg } = pointAt(route, ctx.cum, d);
    const r = rightOf(heading(route[seg], route[seg + 1]));
    const side = Math.floor(d / 21) % 2 ? 1 : -1;
    const o = ctx.halfWidths[seg] + 0.35;
    props.push({ k: 'lamp', x: r2(p.x + r.x * o * side), z: r2(p.z + r.z * o * side) });
  }
  for (let d = ctx.startDist + 8; d < total; d += 29) {
    const { p, seg } = pointAt(route, ctx.cum, d);
    if (ctx.pedSeg[seg]) continue;
    const r = rightOf(heading(route[seg], route[seg + 1]));
    const o = ctx.halfWidths[seg] + 0.45;
    // `s` carries the run number: the renderer strings wires between consecutive poles.
    props.push({ k: 'pole', x: r2(p.x - r.x * o), z: r2(p.z - r.z * o), s: poleIndex++ });
  }

  // ---------------------------------------------------------------- parked cars in the other streets (scenery)
  let count = 0;
  for (const road of data.roads) {
    if (count > 420) break;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i];
      const b = road.points[i + 1];
      const len = dist(a, b);
      const h = heading(a, b);
      const r = rightOf(h);
      for (let t = 6; t < len - 6; t += 5.8) {
        for (const side of [1, -1]) {
          if (rng() > 0.55) continue;
          const lateral = road.width < 6.5 ? road.width / 2 - 0.3 : road.width / 2 - 1.0;
          const c = { x: a.x + ((b.x - a.x) * t) / len + r.x * lateral * side, z: a.z + ((b.z - a.z) * t) / len + r.z * lateral * side };
          if (ctx.corridorClearance(c) < 2.5 || ctx.corridorClearance(c) > 160) continue;
          if (ctx.junctions.some((j) => dist(j, c) < 8) || index.inside(c)) continue;
          const ch = h + (rng() < 0.5 ? Math.PI : 0);
          props.push({ k: 'car', x: r2(c.x), z: r2(c.z), h: r3(ch), s: r2(4.0 + rng() * 0.6), c: CAR_COLORS[Math.floor(rng() * CAR_COLORS.length)] });
          count++;
        }
      }
    }
  }
}

// ------------------------------------------------------------------ helpers

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const round = (p: Vec2): Vec2 => ({ x: r2(p.x), z: r2(p.z) });
const heading = (a: Vec2, b: Vec2) => Math.atan2(b.x - a.x, b.z - a.z);

export function pointAt(route: Vec2[], cum: number[], d: number): { p: Vec2; seg: number } {
  let seg = 0;
  while (seg < route.length - 2 && cum[seg + 1] < d) seg++;
  const l = cum[seg + 1] - cum[seg];
  const t = l > 0 ? Math.max(0, Math.min(1, (d - cum[seg]) / l)) : 0;
  return {
    p: { x: route[seg].x + (route[seg + 1].x - route[seg].x) * t, z: route[seg].z + (route[seg + 1].z - route[seg].z) * t },
    seg,
  };
}

function isConvex(poly: Vec2[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = poly[(i + 2) % poly.length];
    const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

function polyArea(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j].x + poly[i].x) * (poly[j].z - poly[i].z);
  return Math.abs(a / 2);
}

/** Andrew's monotone chain. */
export function convexHull(pts: Vec2[]): Vec2[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.z - b.z);
  if (p.length < 3) return p;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
