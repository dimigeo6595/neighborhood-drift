import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec2 } from '../../domain/math/vec';
import type { Area, Prop, PropKind, TrackData } from '../../domain/track/TrackData';
import { dirtTexture, stoneTexture, sidewalkTexture } from './textures';

/**
 * Street-level scenery: parked cars, street lamps, utility poles and overhead wires,
 * trees by species, hedges, park furniture, the kiosk, café parasols...
 * Each kind is ONE InstancedMesh, so hundreds of props cost a handful of draw calls.
 */
export function buildScenery(data: TrackData, shadows: boolean): THREE.Group {
  const root = new THREE.Group();
  if (data.areas?.length) root.add(buildAreas(data.areas));
  const props = data.props ?? [];
  if (!props.length) return root;

  const byKind = new Map<PropKind, Prop[]>();
  for (const p of props) {
    let l = byKind.get(p.k);
    if (!l) byKind.set(p.k, (l = []));
    l.push(p);
  }

  for (const [kind, list] of byKind) {
    for (const part of PARTS[kind]?.() ?? []) {
      root.add(instanced(part, list, shadows));
    }
  }
  const poles = byKind.get('pole');
  if (poles?.length) root.add(buildWires(poles));
  return root;
}

// ------------------------------------------------------------------ part catalogue

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  /** Use the prop's colour (c) for this part. */
  tint?: boolean;
  /** Stretch along local Z by the prop's size (s), relative to this base length. */
  stretch?: number;
  /** Uniform scale by the prop's size (s). */
  scale?: boolean;
  cast?: boolean;
}

const std = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });

function box(w: number, h: number, d: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
}

function cyl(rTop: number, rBot: number, h: number, x = 0, y = 0, z = 0, seg = 8, rx = 0, rz = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  if (rx || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)));
  g.translate(x, y, z);
  return g;
}

function blob(r: number, x: number, y: number, z: number, sy = 1, detail = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, detail);
  g.scale(1, sy, 1);
  g.translate(x, y, z);
  return g;
}

const merge = (...gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => g.toNonIndexed()));

/** Crown with a few orange facets: the bitter-orange trees (nerantzies) of every Greek square. */
function orangeCrown(): THREE.BufferGeometry {
  const g = blob(1.35, 0, 2.5, 0, 0.95, 1).toNonIndexed();
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  const green = new THREE.Color(0x3d6b2b);
  const orange = new THREE.Color(0xe8891c);
  for (let i = 0; i < n; i += 3) {
    const c = (i * 7919) % 100 < 12 ? orange : green;
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function palmLeaves(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const g = new THREE.BoxGeometry(0.35, 0.04, 2.6);
    g.translate(0, 0, 1.3);
    g.applyMatrix4(new THREE.Matrix4().makeRotationX(0.45));
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(a));
    g.translate(0, 6.6, 0);
    parts.push(g);
  }
  return merge(...parts);
}

const PARTS: Partial<Record<PropKind, () => Part[]>> = {
  car: () => [
    { geo: merge(box(1.76, 0.62, 4.2, 0, 0.62, 0), box(1.7, 0.18, 1.0, 0, 0.98, 1.45)), mat: std(0xffffff, { roughness: 0.35, metalness: 0.3 }), tint: true, stretch: 4.2, cast: true },
    { geo: box(1.52, 0.52, 2.1, 0, 1.18, -0.25), mat: std(0x1a222c, { roughness: 0.15, metalness: 0.5 }), stretch: 4.2 },
    {
      geo: merge(...[[0.8, 1.35], [-0.8, 1.35], [0.8, -1.35], [-0.8, -1.35]].map(([x, z]) => cyl(0.32, 0.32, 0.24, x, 0.32, z, 10, 0, Math.PI / 2))),
      mat: std(0x151515),
      stretch: 4.2,
    },
  ],
  van: () => [
    { geo: box(1.98, 1.75, 4.9, 0, 1.12, 0), mat: std(0xffffff, { roughness: 0.4 }), tint: true, stretch: 4.9, cast: true },
    { geo: box(1.9, 0.6, 0.05, 0, 1.5, 2.46), mat: std(0x1a222c, { roughness: 0.15 }), stretch: 4.9 },
    {
      geo: merge(...[[0.86, 1.6], [-0.86, 1.6], [0.86, -1.6], [-0.86, -1.6]].map(([x, z]) => cyl(0.34, 0.34, 0.26, x, 0.34, z, 10, 0, Math.PI / 2))),
      mat: std(0x151515),
      stretch: 4.9,
    },
  ],
  lamp: () => [
    { geo: cyl(0.05, 0.08, 4.0, 0, 2.0, 0, 6), mat: std(0x6a6f74, { metalness: 0.5 }) },
    { geo: blob(0.28, 0, 4.15, 0, 1, 2), mat: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3d6, emissiveIntensity: 0.35, roughness: 0.3 }) },
  ],
  pole: () => [
    { geo: merge(cyl(0.11, 0.15, 8.6, 0, 4.3, 0, 6), box(1.3, 0.1, 0.1, 0, 8.0, 0, 0, Math.PI / 2, 0)), mat: std(0x6e6458), cast: true },
  ],
  pine: () => [
    { geo: cyl(0.18, 0.3, 6.5, 0.2, 3.2, 0, 6, 0, 0.06), mat: std(0x5a4636), scale: true, cast: true },
    {
      geo: merge(blob(2.6, 0.6, 6.9, 0, 0.45), blob(2.0, -1.2, 6.4, 0.8, 0.5), blob(1.8, 0.4, 7.4, -1.1, 0.45)),
      mat: std(0x2f4a2a, { flatShading: true }),
      scale: true,
      cast: true,
    },
  ],
  orange: () => [
    { geo: cyl(0.1, 0.14, 1.6, 0, 0.8, 0, 6), mat: std(0x5b4636) },
    { geo: orangeCrown(), mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }), cast: true },
  ],
  olive: () => [
    { geo: cyl(0.14, 0.2, 1.7, 0, 0.85, 0, 6), mat: std(0x5b4a3a) },
    { geo: blob(1.7, 0, 2.7, 0, 0.8, 1), mat: std(0x7c8a5a, { flatShading: true }), cast: true },
  ],
  cypress: () => [
    { geo: merge(cyl(0.01, 0.95, 8.5, 0, 5.0, 0, 8), cyl(0.15, 0.2, 0.9, 0, 0.45, 0, 6)), mat: std(0x233d27, { flatShading: true }), scale: true, cast: true },
  ],
  palm: () => [
    { geo: cyl(0.2, 0.28, 6.6, 0, 3.3, 0, 7), mat: std(0x7a6249), scale: true, cast: true },
    { geo: palmLeaves(), mat: std(0x4f7a2e, { side: THREE.DoubleSide }), scale: true, cast: true },
  ],
  hedge: () => [{ geo: box(0.75, 0.85, 1, 0, 0.43, 0), mat: std(0x3c6a2d, { flatShading: true }), stretch: 1, cast: true }],
  fence: () => [{ geo: merge(box(0.04, 1.0, 1, 0, 0.6, 0), box(0.06, 0.06, 1, 0, 1.1, 0)), mat: std(0x50606c, { metalness: 0.6 }), stretch: 1 }],
  bench: () => [
    { geo: merge(box(1.7, 0.07, 0.45, 0, 0.46, 0), box(1.7, 0.38, 0.06, 0, 0.75, -0.22, 0.15)), mat: std(0x8a5a32) },
    { geo: merge(box(0.06, 0.45, 0.45, 0.7, 0.22, 0), box(0.06, 0.45, 0.45, -0.7, 0.22, 0)), mat: std(0x2d2d2d) },
  ],
  slide: () => [
    { geo: merge(box(1.0, 0.08, 1.0, 0, 1.6, -1.2), box(0.08, 1.6, 0.08, 0.45, 0.8, -1.65), box(0.08, 1.6, 0.08, -0.45, 0.8, -1.65)), mat: std(0x2a62b8) },
    { geo: box(0.7, 0.06, 2.6, 0, 0.85, 0.25, -0.6), mat: std(0xe23b2e, { roughness: 0.4 }) },
  ],
  swing: () => [
    { geo: merge(box(3.2, 0.1, 0.1, 0, 2.2, 0), cyl(0.05, 0.05, 2.3, 1.5, 1.1, 0.5, 6, 0.4), cyl(0.05, 0.05, 2.3, 1.5, 1.1, -0.5, 6, -0.4), cyl(0.05, 0.05, 2.3, -1.5, 1.1, 0.5, 6, 0.4), cyl(0.05, 0.05, 2.3, -1.5, 1.1, -0.5, 6, -0.4)), mat: std(0x2a62b8, { metalness: 0.4 }) },
    { geo: merge(box(0.5, 0.05, 0.25, 0.7, 0.5, 0), box(0.5, 0.05, 0.25, -0.7, 0.5, 0)), mat: std(0xf2c12e) },
  ],
  spring: () => [{ geo: merge(cyl(0.06, 0.06, 0.4, 0, 0.2, 0, 6), blob(0.35, 0, 0.6, 0, 0.8, 1)), mat: std(0xffffff), tint: true }],
  bin: () => [{ geo: merge(box(1.25, 1.2, 1.0, 0, 0.75, 0), box(1.3, 0.08, 1.05, 0, 1.38, 0)), mat: std(0xffffff, { roughness: 0.5 }), tint: true, cast: true }],
  planter: () => [
    { geo: box(1.4, 0.45, 0.5, 0, 0.23, 0), mat: std(0xffffff), tint: true },
    { geo: blob(0.32, 0, 0.6, 0, 0.7, 1), mat: std(0x4c7a33, { flatShading: true }) },
  ],
  parasol: () => [
    { geo: cyl(0.03, 0.03, 2.4, 0, 1.2, 0, 6), mat: std(0x888888) },
    { geo: cyl(0.02, 1.7, 0.55, 0, 2.45, 0, 8), mat: std(0xffffff, { side: THREE.DoubleSide }), tint: true, cast: true },
  ],
  table: () => [{ geo: merge(cyl(0.4, 0.4, 0.04, 0, 0.75, 0, 12), cyl(0.03, 0.03, 0.75, 0, 0.37, 0, 6)), mat: std(0xdedede, { metalness: 0.4 }) }],
  kiosk: () => [
    { geo: box(3.0, 2.3, 2.2, 0, 1.15, 0), mat: std(0x2f6b4f, { roughness: 0.5 }), cast: true },
    { geo: box(3.7, 0.14, 2.9, 0, 2.38, 0), mat: std(0xf1f1f1) },
    { geo: box(2.6, 1.0, 0.05, 0, 1.4, 1.12), mat: kioskFront() },
    { geo: box(3.7, 0.05, 1.1, 0, 2.2, 1.9, -0.35), mat: awning() },
  ],
};

function kioskFront(): THREE.Material {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#20262c';
  g.fillRect(0, 0, 256, 96);
  const cols = ['#e63946', '#f1c40f', '#3498db', '#2ecc71', '#ffffff', '#e67e22', '#9b59b6'];
  for (let y = 4; y < 92; y += 22) {
    for (let x = 4; x < 252; x += 14) {
      g.fillStyle = cols[(x * 7 + y * 3) % cols.length];
      g.fillRect(x, y, 11, 18);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });
}

function awning(): THREE.Material {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 16;
  const g = c.getContext('2d')!;
  for (let x = 0; x < 128; x += 16) {
    g.fillStyle = (x / 16) % 2 ? '#ffffff' : '#c8282d';
    g.fillRect(x, 0, 16, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide });
}

// ------------------------------------------------------------------ builders

function instanced(part: Part, list: Prop[], shadows: boolean): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(part.geo, part.mat, list.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  list.forEach((p, i) => {
    q.setFromAxisAngle(up, p.h ?? 0);
    const s = p.s ?? 1;
    const scale = part.stretch ? new THREE.Vector3(1, 1, s / part.stretch) : part.scale ? new THREE.Vector3(s, s, s) : new THREE.Vector3(1, 1, 1);
    m.compose(new THREE.Vector3(p.x, 0, p.z), q, scale);
    mesh.setMatrixAt(i, m);
    if (part.tint) mesh.setColorAt(i, color.setHex(p.c ?? 0xffffff));
  });
  mesh.castShadow = shadows && !!part.cast;
  mesh.receiveShadow = shadows;
  mesh.computeBoundingSphere();
  return mesh;
}

/** Sagging overhead wires between consecutive utility poles (the Athenian skyline). */
function buildWires(poles: Prop[]): THREE.LineSegments {
  const sorted = [...poles].sort((a, b) => (a.s ?? 0) - (b.s ?? 0));
  const pts: number[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d > 45 || d < 2) continue;
    const px = -(b.z - a.z) / d;
    const pz = (b.x - a.x) / d;
    for (const off of [-0.55, 0, 0.55]) {
      const N = 8;
      for (let k = 0; k < N; k++) {
        for (const t of [k / N, (k + 1) / N]) {
          const sag = Math.sin(t * Math.PI) * (0.5 + d * 0.012);
          pts.push(a.x + (b.x - a.x) * t + px * off, 8.0 - sag, a.z + (b.z - a.z) * t + pz * off);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1e1e1e }));
}

function buildAreas(areas: Area[]): THREE.Group {
  const g = new THREE.Group();
  const mats = {
    dirt: { mat: new THREE.MeshStandardMaterial({ map: dirtTexture(), roughness: 1 }), y: 0.1, uv: 4 },
    grass: { mat: new THREE.MeshStandardMaterial({ color: 0x6f8f45, roughness: 1 }), y: 0.11, uv: 4 },
    stone: { mat: new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 0.9 }), y: 0.12, uv: 5 },
    paving: { mat: new THREE.MeshStandardMaterial({ map: sidewalkTexture(), roughness: 0.9 }), y: 0.12, uv: 2.5 },
  };
  for (const a of areas) {
    const m = mats[a.kind];
    g.add(new THREE.Mesh(flatPolygon(a.polygon, m.y, m.uv), m.mat));
  }
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.receiveShadow = true;
  });
  return g;
}

function flatPolygon(poly: Vec2[], y: number, uvScale: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const tris = THREE.ShapeUtils.triangulateShape(poly.map((p) => new THREE.Vector2(p.x, p.z)), []);
  for (const [a, b, c] of tris) {
    const p0 = poly[a], p1 = poly[b], p2 = poly[c];
    const cross = (p1.x - p0.x) * (p2.z - p0.z) - (p1.z - p0.z) * (p2.x - p0.x);
    for (const p of cross < 0 ? [p0, p1, p2] : [p0, p2, p1]) {
      pos.push(p.x, y, p.z);
      uv.push(p.x / uvScale, p.z / uvScale);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
