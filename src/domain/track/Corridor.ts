import type { Vec2 } from '../math/vec';
import type { Barrier } from './TrackData';

/**
 * Builds the track limits: two continuous barrier lines that follow the route
 * at a given half-width, with mitred corners, plus caps at both ends.
 * Side streets that are not part of the route get closed off automatically,
 * because the barrier line simply runs across their mouths.
 */
export function buildCorridor(route: readonly Vec2[], halfWidths: readonly number[]): Barrier[] {
  if (route.length < 2) return [];
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  for (let i = 0; i < route.length; i++) {
    for (const side of [1, -1] as const) {
      (side === 1 ? left : right).push(offsetVertex(route, halfWidths, i, side));
    }
  }
  const barriers: Barrier[] = [];
  for (const line of [left, right]) {
    for (let i = 0; i < line.length - 1; i++) barriers.push({ a: line[i], b: line[i + 1] });
  }
  barriers.push({ a: left[0], b: right[0] });
  barriers.push({ a: left[left.length - 1], b: right[right.length - 1] });
  return barriers;
}

function segNormal(a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l = Math.hypot(dx, dz);
  return { x: -dz / l, z: dx / l };
}

function offsetVertex(route: readonly Vec2[], hw: readonly number[], i: number, side: 1 | -1): Vec2 {
  const p = route[i];
  if (i === 0 || i === route.length - 1) {
    const k = i === 0 ? 0 : i - 1;
    const n = segNormal(route[k], route[k + 1]);
    return { x: p.x + n.x * hw[k] * side, z: p.z + n.z * hw[k] * side };
  }
  // Intersect the two offset lines that meet at this vertex (miter join).
  const n0 = segNormal(route[i - 1], p);
  const n1 = segNormal(p, route[i + 1]);
  const a0 = { x: route[i - 1].x + n0.x * hw[i - 1] * side, z: route[i - 1].z + n0.z * hw[i - 1] * side };
  const a1 = { x: p.x + n0.x * hw[i - 1] * side, z: p.z + n0.z * hw[i - 1] * side };
  const b0 = { x: p.x + n1.x * hw[i] * side, z: p.z + n1.z * hw[i] * side };
  const b1 = { x: route[i + 1].x + n1.x * hw[i] * side, z: route[i + 1].z + n1.z * hw[i] * side };
  const rx = a1.x - a0.x, rz = a1.z - a0.z, sx = b1.x - b0.x, sz = b1.z - b0.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return a1; // straight continuation
  const t = ((b0.x - a0.x) * sz - (b0.z - a0.z) * sx) / den;
  const q = { x: a0.x + rx * t, z: a0.z + rz * t };
  // Limit very sharp miters.
  const maxLen = Math.max(hw[i - 1], hw[i]) * 3;
  const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
  return d > maxLen ? { x: p.x + (dx / d) * maxLen, z: p.z + (dz / d) * maxLen } : q;
}
