import { forwardOf, pointInPolygon, rightOf, segmentsIntersect, type Vec2 } from '../math/vec';
import type { Barrier, BoostPad, Building, Ramp, TrackData } from './TrackData';

/** Collision half-thickness of a barrier (a bit wider than it looks, so nothing tunnels through). */
export const BARRIER_HALF_THICKNESS = 0.55;
/** Barriers are solid far above their visual height: you can't jump out of the track. */
export const BARRIER_HEIGHT = 60;

/**
 * Uniform spatial hash grid: answers "which objects are near this point?" in O(1)
 * instead of scanning every building on every physics tick.
 */
class SpatialGrid<T> {
  private readonly cells = new Map<number, T[]>();
  private static readonly EMPTY: never[] = [];

  constructor(private readonly cellSize: number) {}

  private key(cx: number, cz: number): number {
    // Pack two signed 16-bit cell coordinates into one number key.
    return ((cx + 32768) << 16) | (cz + 32768);
  }

  insert(item: T, minX: number, minZ: number, maxX: number, maxZ: number): void {
    const c0x = Math.floor(minX / this.cellSize);
    const c0z = Math.floor(minZ / this.cellSize);
    const c1x = Math.floor(maxX / this.cellSize);
    const c1z = Math.floor(maxZ / this.cellSize);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const k = this.key(cx, cz);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(item);
      }
    }
  }

  query(x: number, z: number): readonly T[] {
    return this.cells.get(this.key(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize))) ?? SpatialGrid.EMPTY;
  }
}

interface IndexedBuilding extends Building {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * TrackWorld is the queryable, runtime form of TrackData.
 * The whole world is treated as a height field: ground (0), ramps and building roofs.
 * A sudden height step taller than the car can climb is a wall.
 */
export class TrackWorld {
  private readonly buildingGrid = new SpatialGrid<IndexedBuilding>(24);
  private readonly rampGrid = new SpatialGrid<Ramp>(24);
  private readonly padGrid = new SpatialGrid<BoostPad>(24);
  private readonly barrierGrid = new SpatialGrid<Barrier>(16);

  constructor(readonly data: TrackData) {
    for (const b of data.buildings) {
      const xs = b.footprint.map((p) => p.x);
      const zs = b.footprint.map((p) => p.z);
      const ib: IndexedBuilding = {
        ...b,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
      };
      this.buildingGrid.insert(ib, ib.minX, ib.minZ, ib.maxX, ib.maxZ);
    }
    // Obstacles (parked cars, kiosks...) collide exactly like small buildings.
    for (const o of data.obstacles ?? []) {
      const xs = o.footprint.map((p) => p.x);
      const zs = o.footprint.map((p) => p.z);
      const ib: IndexedBuilding = {
        footprint: o.footprint,
        height: o.height,
        style: -1,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
      };
      this.buildingGrid.insert(ib, ib.minX, ib.minZ, ib.maxX, ib.maxZ);
    }
    for (const r of data.ramps) {
      const ext = Math.max(r.length, r.width) / 2 + 1;
      this.rampGrid.insert(r, r.center.x - ext, r.center.z - ext, r.center.x + ext, r.center.z + ext);
    }
    for (const w of data.barriers) {
      const t = BARRIER_HALF_THICKNESS + 0.8;
      this.barrierGrid.insert(
        w,
        Math.min(w.a.x, w.b.x) - t,
        Math.min(w.a.z, w.b.z) - t,
        Math.max(w.a.x, w.b.x) + t,
        Math.max(w.a.z, w.b.z) + t,
      );
    }
    for (const p of data.boostPads) {
      const ext = Math.max(p.length, p.width) / 2 + 1;
      this.padGrid.insert(p, p.center.x - ext, p.center.z - ext, p.center.x + ext, p.center.z + ext);
    }
  }

  /**
   * Height of the solid surface at (x, z).
   * Pass includeBarriers = false for things that should ignore track limits (e.g. the camera).
   */
  groundHeight(x: number, z: number, includeBarriers = true): number {
    const b = this.data.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return 1000; // boundary wall

    if (includeBarriers) {
      for (const w of this.barrierGrid.query(x, z)) {
        if (distToSegment(x, z, w.a, w.b) < BARRIER_HALF_THICKNESS) return BARRIER_HEIGHT;
      }
    }

    let h = 0;
    for (const r of this.rampGrid.query(x, z)) {
      const rh = rampHeightAt(r, x, z);
      if (rh > h) h = rh;
    }
    const p = { x, z };
    for (const bld of this.buildingGrid.query(x, z)) {
      if (bld.height <= h) continue;
      if (x < bld.minX || x > bld.maxX || z < bld.minZ || z > bld.maxZ) continue;
      if (pointInPolygon(p, bld.footprint)) h = bld.height;
    }
    return h;
  }

  /**
   * The real normal of the solid thing at point p (a barrier, a building wall, a ramp side),
   * oriented towards `toward` (the car's centre). Used for clean wall slides.
   */
  surfaceNormal(px: number, pz: number, toward: Vec2): Vec2 | undefined {
    const orient = (nx: number, nz: number, ox: number, oz: number): Vec2 => {
      const s = (toward.x - ox) * nx + (toward.z - oz) * nz >= 0 ? 1 : -1;
      return { x: nx * s, z: nz * s };
    };
    // Barriers: perpendicular of the nearest segment.
    let best = BARRIER_HALF_THICKNESS + 0.6;
    let n: Vec2 | undefined;
    for (const w of this.barrierGrid.query(px, pz)) {
      const d = distToSegment(px, pz, w.a, w.b);
      if (d < best) {
        best = d;
        const dx = w.b.x - w.a.x;
        const dz = w.b.z - w.a.z;
        const l = Math.hypot(dx, dz) || 1;
        n = orient(-dz / l, dx / l, w.a.x, w.a.z);
      }
    }
    if (n) return n;
    // Buildings and obstacles: the face we came through, i.e. the nearest edge whose
    // outer side faces the car (picking just the nearest edge can return a side face
    // whose normal points *into* the car's motion, which pins the car in place).
    const p = { x: px, z: pz };
    for (const b of this.buildingGrid.query(px, pz)) {
      if (px < b.minX - 0.5 || px > b.maxX + 0.5 || pz < b.minZ - 0.5 || pz > b.maxZ + 0.5) continue;
      if (!pointInPolygon(p, b.footprint)) continue;
      const fp = b.footprint;
      let bestFacing = Infinity;
      let bestAny = Infinity;
      let facing: Vec2 | undefined;
      let any: Vec2 | undefined;
      for (let i = 0; i < fp.length; i++) {
        const a = fp[i];
        const c = fp[(i + 1) % fp.length];
        const dx = c.x - a.x;
        const dz = c.z - a.z;
        const l = Math.hypot(dx, dz) || 1;
        let nx = -dz / l;
        let nz = dx / l;
        const mx = (a.x + c.x) / 2;
        const mz = (a.z + c.z) / 2;
        if (pointInPolygon({ x: mx + nx * 0.05, z: mz + nz * 0.05 }, fp)) {
          nx = -nx;
          nz = -nz;
        }
        const d = distToSegment(px, pz, a, c);
        if ((toward.x - mx) * nx + (toward.z - mz) * nz > 0 && d < bestFacing) {
          bestFacing = d;
          facing = { x: nx, z: nz };
        }
        if (d < bestAny) {
          bestAny = d;
          any = orient(nx, nz, a.x, a.z);
        }
      }
      return facing ?? any;
    }
    // Ramp sides / back: along the ramp's own axes.
    for (const r of this.rampGrid.query(px, pz)) {
      if (rampHeightAt(r, px, pz) <= 0) continue;
      const f = forwardOf(r.heading);
      const rt = rightOf(r.heading);
      const { along, side } = toLocal(r.center, r.heading, px, pz);
      const toSide = r.width / 2 - Math.abs(side);
      const toBack = r.length / 2 - along;
      return toSide < toBack ? orient(rt.x, rt.z, px, pz) : orient(f.x, f.z, px, pz);
    }
    return undefined;
  }

  /** Swept test: does moving from `from` to `to` pass straight through a barrier? */
  crossesBarrier(from: Vec2, to: Vec2): boolean {
    for (const w of this.barrierGrid.query(to.x, to.z)) {
      if (segmentsIntersect(from, to, w.a, w.b)) return true;
    }
    return false;
  }

  /** Returns the boost pad under (x, z), if any. */
  boostPadAt(x: number, z: number): BoostPad | undefined {
    for (const pad of this.padGrid.query(x, z)) {
      const local = toLocal(pad.center, pad.heading, x, z);
      if (Math.abs(local.along) <= pad.length / 2 && Math.abs(local.side) <= pad.width / 2) return pad;
    }
    return undefined;
  }
}

function distToSegment(x: number, z: number, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
}

/** Converts a world point into a ramp/pad's local frame (along its heading, and sideways). */
function toLocal(center: Vec2, heading: number, x: number, z: number): { along: number; side: number } {
  const f = forwardOf(heading);
  const r = rightOf(heading);
  const dx = x - center.x;
  const dz = z - center.z;
  return { along: dx * f.x + dz * f.z, side: dx * r.x + dz * r.z };
}

export function rampHeightAt(r: Ramp, x: number, z: number): number {
  const { along, side } = toLocal(r.center, r.heading, x, z);
  if (Math.abs(side) > r.width / 2) return 0;
  const u = along / r.length + 0.5; // 0 at entry, 1 at exit
  if (u < 0 || u > 1) return 0;
  if (r.kind === 'kicker') {
    // Slightly curved lip (u^1.7) launches the car upward like a real kicker.
    return r.height * Math.pow(u, 1.7);
  }
  // Bumps fade out over their last 2 m sideways, so you can clip their edge.
  const edge = Math.min(1, (r.width / 2 - Math.abs(side)) / 2);
  return r.height * 0.5 * (1 - Math.cos(u * Math.PI * 2)) * edge;
}
