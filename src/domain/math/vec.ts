/**
 * Minimal vector math for the domain layer.
 *
 * The domain deliberately does NOT depend on Three.js: the simulation must be
 * testable in Node and portable (e.g. to the later C# version) without a renderer.
 * Coordinate system: Y is up, the ground plane is XZ.
 */
export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const v2 = (x: number, z: number): Vec2 => ({ x, z });
export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Frame-rate independent exponential approach: moves `current` toward `target`. */
export const approach = (current: number, target: number, rate: number, dt: number): number =>
  target + (current - target) * Math.exp(-rate * dt);

/** Wraps an angle to (-PI, PI]. */
export const wrapAngle = (a: number): number => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};

export const dot2 = (a: Vec2, b: Vec2): number => a.x * b.x + a.z * b.z;
export const len2 = (a: Vec2): number => Math.hypot(a.x, a.z);
export const sub2 = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, z: a.z - b.z });
export const add2 = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, z: a.z + b.z });
export const scale2 = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, z: a.z * s });
export const norm2 = (a: Vec2): Vec2 => {
  const l = len2(a);
  return l > 1e-9 ? { x: a.x / l, z: a.z / l } : { x: 0, z: 0 };
};

/** Unit forward vector for a heading (yaw). Yaw 0 faces +Z. */
export const forwardOf = (yaw: number): Vec2 => ({ x: Math.sin(yaw), z: Math.cos(yaw) });

/**
 * Unit right vector for a heading, as seen by a camera behind the car.
 * Turning right therefore means yaw DEcreases.
 */
export const rightOf = (yaw: number): Vec2 => ({ x: -Math.cos(yaw), z: Math.sin(yaw) });

/** Signed 2D cross product (XZ plane). */
const cross2 = (a: Vec2, b: Vec2): number => a.x * b.z - a.z * b.x;

/** Returns true if segment p1-p2 intersects segment q1-q2. */
export function segmentsIntersect(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): boolean {
  const r = sub2(p2, p1);
  const s = sub2(q2, q1);
  const denom = cross2(r, s);
  if (Math.abs(denom) < 1e-12) return false;
  const qp = sub2(q1, p1);
  const t = cross2(qp, s) / denom;
  const u = cross2(qp, r) / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

/** Ray-casting point-in-polygon test on the XZ plane. */
export function pointInPolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Deterministic seeded RNG (mulberry32), so generated levels are identical on every device. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
