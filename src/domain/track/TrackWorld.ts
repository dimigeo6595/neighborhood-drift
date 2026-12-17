import { forwardOf, pointInPolygon, rightOf, type Vec2 } from '../math/vec';
import type { BoostPad, Building, Ramp, TrackData } from './TrackData';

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
    for (const r of data.ramps) {
      const ext = Math.max(r.length, r.width) / 2 + 1;
      this.rampGrid.insert(r, r.center.x - ext, r.center.z - ext, r.center.x + ext, r.center.z + ext);
    }
    for (const p of data.boostPads) {
      const ext = Math.max(p.length, p.width) / 2 + 1;
      this.padGrid.insert(p, p.center.x - ext, p.center.z - ext, p.center.x + ext, p.center.z + ext);
    }
  }

  /** Height of the drivable surface at (x, z). */
  groundHeight(x: number, z: number): number {
    const b = this.data.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return 1000; // boundary wall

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

  /** Returns the boost pad under (x, z), if any. */
  boostPadAt(x: number, z: number): BoostPad | undefined {
    for (const pad of this.padGrid.query(x, z)) {
      const local = toLocal(pad.center, pad.heading, x, z);
      if (Math.abs(local.along) <= pad.length / 2 && Math.abs(local.side) <= pad.width / 2) return pad;
    }
    return undefined;
  }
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
