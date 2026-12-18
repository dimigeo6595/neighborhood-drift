import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildScenery } from './SceneryBuilder';
import { convexHull } from '../tracks/osm/Decorator';
import { createRng, forwardOf, rightOf, wrapAngle, type Vec2 } from '../../domain/math/vec';
import type { Barrier, Building, Gate, Ramp, TrackData } from '../../domain/track/TrackData';
import { rampHeightAt, type TrackWorld } from '../../domain/track/TrackWorld';
import { asphaltTexture, barrierTexture, boostPadTexture, checkerTexture, chevronTexture, facadeAwningTexture, facadeTexture, rampTexture, roofTileTexture, shopTexture, sidewalkTexture } from './textures';

/** Facade tints: whites, creams, ochres, pastel; index 6 = kiosk. */
const FACADE_COLORS = [0xffffff, 0xf3e6cc, 0xe8d3a8, 0xd9d6cf, 0xf1e2a0, 0xe9c4b0, 0x2f6fa8];
const SIDEWALK = 2.6;

export interface GateVisual {
  beam: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
}

export interface WorldVisuals {
  root: THREE.Group;
  gates: GateVisual[];
  padTexture: THREE.Texture;
}

/**
 * Turns TrackData into Three.js meshes. Static geometry is merged into a handful of
 * meshes and repeated objects use InstancedMesh, which keeps draw calls low on phones.
 */
export function buildWorld(data: TrackData, world: TrackWorld, shadows: boolean): WorldVisuals {
  const root = new THREE.Group();
  root.add(buildGround(data, shadows));
  root.add(buildRoads(data, shadows));
  if (data.plazas?.length && !data.areas?.length) root.add(buildPlazas(data.plazas, shadows));
  root.add(buildMarkings(data));
  root.add(buildBuildings(data.buildings, shadows));
  root.add(buildRoofDetails(data.buildings));
  root.add(buildTrees(data.trees, shadows));
  root.add(buildScenery(data, shadows));
  for (const r of data.ramps) root.add(buildRamp(r, shadows));
  if (data.barriers.length) {
    root.add(buildBarriers(data.barriers, shadows));
    root.add(buildCornerSigns(data));
  }
  const padTexture = boostPadTexture();
  root.add(buildPads(data, world, padTexture));
  const gates = data.gates.map((g, i) => buildGate(g, i === data.gates.length - 1, root));
  buildStartArch(data, root);
  root.add(buildHills(data));
  return { root, gates, padTexture };
}

// ------------------------------------------------------------------ ground & roads

function buildGround(data: TrackData, shadows: boolean): THREE.Mesh {
  const b = data.bounds;
  const size = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) + 1600;
  const geo = new THREE.PlaneGeometry(size, size);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0xb9ad96, roughness: 1 });
  const m = new THREE.Mesh(geo, mat);
  m.position.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
  m.receiveShadow = shadows;
  return m;
}

/** A flat strip along a polyline, with world-space UVs so overlapping strips line up perfectly. */
function stripGeometry(points: Vec2[], width: number, y: number, uvScale: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const nx = (-dz / len) * (width / 2);
    const nz = (dx / len) * (width / 2);
    const quad = [
      [a.x + nx, a.z + nz],
      [a.x - nx, a.z - nz],
      [b.x - nx, b.z - nz],
      [b.x + nx, b.z + nz],
    ];
    for (const idx of [0, 2, 1, 0, 3, 2]) {
      // (this winding makes the strip face up)
      const [x, z] = quad[idx];
      pos.push(x, y, z);
      uv.push(x / uvScale, z / uvScale);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function buildRoads(data: TrackData, shadows: boolean): THREE.Group {
  const group = new THREE.Group();
  const swMat = new THREE.MeshStandardMaterial({ map: sidewalkTexture(), roughness: 0.95 });
  const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.9 });
  const pedMat = new THREE.MeshStandardMaterial({ map: sidewalkTexture(), color: 0xe6d3c4, roughness: 0.9 });
  for (const r of data.roads) {
    const sw = new THREE.Mesh(stripGeometry(r.points, r.width + SIDEWALK * 2, 0.03, 3), swMat);
    // Pedestrian streets are paved with slabs, cars only "visit".
    const road = new THREE.Mesh(stripGeometry(r.points, r.width, r.ped ? 0.065 : 0.06, r.ped ? 2.2 : 10), r.ped ? pedMat : roadMat);
    sw.receiveShadow = road.receiveShadow = shadows;
    group.add(sw, road);
  }
  return group;
}

/** Paved squares (plateies): marble-ish paving slabs. */
function buildPlazas(plazas: Vec2[][], shadows: boolean): THREE.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  for (const poly of plazas) {
    const tris = THREE.ShapeUtils.triangulateShape(poly.map((p) => new THREE.Vector2(p.x, p.z)), []);
    for (const [a, b, c] of tris) {
      const p0 = poly[a], p1 = poly[b], p2 = poly[c];
      const cross = (p1.x - p0.x) * (p2.z - p0.z) - (p1.z - p0.z) * (p2.x - p0.x);
      for (const p of cross < 0 ? [p0, p1, p2] : [p0, p2, p1]) {
        pos.push(p.x, 0.09, p.z);
        uv.push(p.x / 2.5, p.z / 2.5);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const tex = sidewalkTexture();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, color: 0xf3eee4, roughness: 0.8 }));
  m.receiveShadow = shadows;
  return m;
}

/** Lane dashes and zebra crossings (instanced quads). */
function buildMarkings(data: TrackData): THREE.Group {
  const dashes: THREE.Matrix4[] = [];
  const zebras: THREE.Matrix4[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  const crossings: { p: Vec2; width: number; road: number }[] = [];
  data.roads.forEach((a, ia) => {
    data.roads.forEach((b, ib) => {
      if (ia === ib) return;
      const p = intersect(a.points[0], a.points[a.points.length - 1], b.points[0], b.points[b.points.length - 1]);
      if (p) crossings.push({ p, width: b.width, road: ia });
    });
  });

  data.roads.forEach((r, ri) => {
    if (r.ped) return;
    const a = r.points[0];
    const b = r.points[r.points.length - 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const dir = { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
    const angle = Math.atan2(dir.x, dir.z);
    q.setFromAxisAngle(up, angle);
    const mine = crossings.filter((c) => c.road === ri);
    const blocked = (s: number) =>
      mine.some((c) => Math.abs((c.p.x - a.x) * dir.x + (c.p.z - a.z) * dir.z - s) < c.width / 2 + SIDEWALK + 2);
    for (let s = 2; s < len; s += 7) {
      if (blocked(s)) continue;
      const offsets = r.major ? [-r.width / 4, r.width / 4] : [0];
      for (const o of offsets) {
        m.compose(
          new THREE.Vector3(a.x + dir.x * s - dir.z * o, 0.08, a.z + dir.z * s + dir.x * o),
          q,
          new THREE.Vector3(0.16, 1, 3),
        );
        dashes.push(m.clone());
      }
    }
    for (const c of mine) {
      const s = (c.p.x - a.x) * dir.x + (c.p.z - a.z) * dir.z;
      for (const side of [-1, 1]) {
        const d = s + side * (c.width / 2 + SIDEWALK + 2);
        for (let k = -r.width / 2 + 0.8; k < r.width / 2 - 0.5; k += 1.2) {
          m.compose(
            new THREE.Vector3(a.x + dir.x * d - dir.z * k, 0.08, a.z + dir.z * d + dir.x * k),
            q,
            new THREE.Vector3(0.6, 1, 3),
          );
          zebras.push(m.clone());
        }
      }
    }
  });

  const plane = new THREE.PlaneGeometry(1, 1);
  plane.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0xf4f1e6, roughness: 0.7 });
  const group = new THREE.Group();
  for (const list of [dashes, zebras]) {
    const inst = new THREE.InstancedMesh(plane, mat, list.length);
    list.forEach((mm, i) => inst.setMatrixAt(i, mm));
    group.add(inst);
  }
  return group;
}

function intersect(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): Vec2 | undefined {
  const rx = p2.x - p1.x, rz = p2.z - p1.z, sx = q2.x - q1.x, sz = q2.z - q1.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return undefined;
  const t = ((q1.x - p1.x) * sz - (q1.z - p1.z) * sx) / den;
  const u = ((q1.x - p1.x) * rz - (q1.z - p1.z) * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return undefined;
  return { x: p1.x + rx * t, z: p1.z + rz * t };
}

// ------------------------------------------------------------------ buildings

/** Collects one merged mesh's attributes. */
class MeshData {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  push(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: THREE.Color, shade = 1): void {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(c.r * shade, c.g * shade, c.b * shade);
  }
  mesh(mat: THREE.Material, shadows: boolean): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = shadows;
    return m;
  }
}

/**
 * Buildings as a few merged meshes: facades (two variants), shop-front ground floors,
 * flat concrete roofs and red-tiled hip roofs.
 */
function buildBuildings(buildings: Building[], shadows: boolean): THREE.Group {
  const facades = [new MeshData(), new MeshData()];
  const shops = new MeshData();
  const flat = new MeshData();
  const tiled = new MeshData();
  const c = new THREE.Color();
  const white = new THREE.Color(0xffffff);
  const FLOOR = 3.1;
  const BAY = 3.6;
  const SHOP_H = 3.8;

  const quad = (m: MeshData, a: Vec2, d: Vec2, y0: number, y1: number, u1: number, v0: number, v1: number, nx: number, nz: number, out: boolean, col: THREE.Color, shadeBottom: number) => {
    const A0 = [a.x, y0, a.z, 0, v0];
    const B0 = [d.x, y0, d.z, u1, v0];
    const A1 = [a.x, y1, a.z, 0, v1];
    const B1 = [d.x, y1, d.z, u1, v1];
    for (const v of out ? [A0, B0, B1, A0, B1, A1] : [A0, B1, B0, A0, A1, B1]) {
      m.push(v[0], v[1], v[2], nx, 0, nz, v[3], v[4], col, v[1] === y0 ? shadeBottom : 1);
    }
  };

  for (const b of buildings) {
    c.setHex(FACADE_COLORS[b.style] ?? 0xffffff);
    const fp = b.footprint;
    const h = b.height;
    const facade = facades[b.facade === 1 ? 1 : 0];
    const shop = b.shop && h > SHOP_H + 2;
    for (let i = 0; i < fp.length; i++) {
      const a = fp[i];
      const d = fp[(i + 1) % fp.length];
      const dx = d.x - a.x;
      const dz = d.z - a.z;
      const len = Math.hypot(dx, dz);
      let nx = dz / len;
      let nz = -dx / len;
      const mid = { x: (a.x + d.x) / 2 + nx * 0.05, z: (a.z + d.z) / 2 + nz * 0.05 };
      if (pointInside(mid, fp)) {
        nx = -nx;
        nz = -nz;
      }
      const out = -dz * nx + dx * nz > 0;
      const bays = Math.max(1, Math.round(len / BAY));
      if (shop) {
        quad(shops, a, d, 0, SHOP_H, Math.max(1, Math.round(len / 4)) / 4, 0, 1, nx, nz, out, white, 1);
        quad(facade, a, d, SHOP_H, h, bays, 0, (h - SHOP_H) / FLOOR, nx, nz, out, c, 0.95);
      } else {
        quad(facade, a, d, 0, h, bays, 0, h / FLOOR, nx, nz, out, c, 0.78);
      }
    }
    // Roof: a flat slab, or a red-tiled hip roof (pyramid to the centroid) on convex footprints.
    const contour = fp.map((p) => new THREE.Vector2(p.x, p.z));
    if (b.roof === 'tiled') {
      const hull = convexHull(fp);
      const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length;
      const cz = hull.reduce((s, p) => s + p.z, 0) / hull.length;
      const span = Math.min(...hull.map((p) => Math.hypot(p.x - cx, p.z - cz)));
      const top = h + Math.min(2.4, Math.max(1.2, span * 0.45));
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i];
        const d = hull[(i + 1) % hull.length];
        // Eaves overhang a little.
        const ea = { x: cx + (a.x - cx) * 1.06, z: cz + (a.z - cz) * 1.06 };
        const ed = { x: cx + (d.x - cx) * 1.06, z: cz + (d.z - cz) * 1.06 };
        const ux = ed.x - ea.x, uz = ed.z - ea.z;
        const vx = cx - ea.x, vy = top - h, vz = cz - ea.z;
        // Face normal = u × v, with u = eave edge (ux, 0, uz) and v = eave → apex (vx, vy, vz).
        let nx = -uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy;
        if (ny < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const l = Math.hypot(nx, ny, nz) || 1;
        const cross = ux * vz - uz * vx;
        const tri = cross < 0 ? [ea, ed] : [ed, ea];
        const elen = Math.hypot(ux, uz);
        tiled.push(tri[0].x, h - 0.1, tri[0].z, nx / l, ny / l, nz / l, 0, 0, white);
        tiled.push(tri[1].x, h - 0.1, tri[1].z, nx / l, ny / l, nz / l, elen / 3, 0, white);
        tiled.push(cx, top, cz, nx / l, ny / l, nz / l, elen / 6, Math.hypot(vx, vy, vz) / 3, white);
      }
    } else {
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const t of tris) {
        const [i0, i1, i2] = t;
        const p0 = fp[i0], p1 = fp[i1], p2 = fp[i2];
        const cross = (p1.x - p0.x) * (p2.z - p0.z) - (p1.z - p0.z) * (p2.x - p0.x);
        for (const p of cross < 0 ? [p0, p1, p2] : [p0, p2, p1]) flat.push(p.x, h, p.z, 0, 1, 0, 0.05, 0.95, c, 0.82);
      }
    }
  }
  const g = new THREE.Group();
  g.add(
    facades[0].mesh(new THREE.MeshStandardMaterial({ map: facadeTexture(), vertexColors: true, roughness: 0.85 }), shadows),
    facades[1].mesh(new THREE.MeshStandardMaterial({ map: facadeAwningTexture(), vertexColors: true, roughness: 0.85 }), shadows),
    shops.mesh(new THREE.MeshStandardMaterial({ map: shopTexture(), vertexColors: true, roughness: 0.6 }), shadows),
    flat.mesh(new THREE.MeshStandardMaterial({ map: facadeTexture(), vertexColors: true, roughness: 0.9 }), shadows),
    tiled.mesh(new THREE.MeshStandardMaterial({ map: roofTileTexture(), vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), shadows),
  );
  return g;
}

function pointInside(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** Solar water heaters and water tanks on the roofs. Very Greek. */
function buildRoofDetails(buildings: Building[]): THREE.Group {
  const rng = createRng(42);
  const panels: THREE.Matrix4[] = [];
  const tanks: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion();
  for (const b of buildings) {
    if (b.height < 6 || b.roof === 'tiled' || rng() < 0.35) continue;
    const xs = b.footprint.map((p) => p.x);
    const zs = b.footprint.map((p) => p.z);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2 + (rng() - 0.5) * 4;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2 + (rng() - 0.5) * 4;
    q.setFromEuler(new THREE.Euler(-0.6, Math.PI, 0));
    panels.push(new THREE.Matrix4().compose(new THREE.Vector3(cx, b.height + 0.8, cz), q, new THREE.Vector3(2, 1.4, 0.08)));
    tanks.push(
      new THREE.Matrix4().compose(new THREE.Vector3(cx, b.height + 1.5, cz - 0.8), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Vector3(0.45, 1.8, 0.45)),
    );
  }
  const group = new THREE.Group();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x1d2d4a, roughness: 0.3, metalness: 0.4 });
  const pInst = new THREE.InstancedMesh(box, panelMat, panels.length);
  panels.forEach((m, i) => pInst.setMatrixAt(i, m));
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
  const tankMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.5, metalness: 0.5 });
  const tInst = new THREE.InstancedMesh(cyl, tankMat, tanks.length);
  tanks.forEach((m, i) => tInst.setMatrixAt(i, m));
  group.add(pInst, tInst);
  return group;
}

// ------------------------------------------------------------------ trees, hills

function buildTrees(trees: Vec2[], shadows: boolean): THREE.Group {
  const rng = createRng(7);
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.22, 2.4, 6);
  trunkGeo.translate(0, 1.2, 0);
  const crownGeo = new THREE.IcosahedronGeometry(1.7, 1);
  crownGeo.translate(0, 3.4, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5b4636 }), trees.length);
  const crowns = new THREE.InstancedMesh(
    crownGeo,
    new THREE.MeshStandardMaterial({ color: 0x3f6b2e, roughness: 0.9, flatShading: true }),
    trees.length,
  );
  const m = new THREE.Matrix4();
  const color = new THREE.Color();
  trees.forEach((t, i) => {
    const s = 0.8 + rng() * 0.5;
    m.compose(new THREE.Vector3(t.x, 0, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6), new THREE.Vector3(s, s, s));
    trunks.setMatrixAt(i, m);
    crowns.setMatrixAt(i, m);
    color.setHSL(0.25 + rng() * 0.06, 0.45, 0.28 + rng() * 0.08);
    crowns.setColorAt(i, color);
  });
  crowns.castShadow = shadows;
  const g = new THREE.Group();
  g.add(trunks, crowns);
  return g;
}

/** Low-poly mountains on the horizon (Hymettus, Parnitha...). */
function buildHills(data: TrackData): THREE.Group {
  const g = new THREE.Group();
  const rng = createRng(99);
  const cx = (data.bounds.minX + data.bounds.maxX) / 2;
  const cz = (data.bounds.minZ + data.bounds.maxZ) / 2;
  const mat = new THREE.MeshStandardMaterial({ color: 0x8c95a3, roughness: 1, flatShading: true, fog: true });
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + rng() * 0.2;
    const r = 1100 + rng() * 300;
    const h = 120 + rng() * 260;
    const geo = new THREE.ConeGeometry(260 + rng() * 260, h, 7, 1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx + Math.sin(a) * r, h / 2 - 10, cz + Math.cos(a) * r);
    mesh.rotation.y = rng() * 6;
    g.add(mesh);
  }
  return g;
}

// ------------------------------------------------------------------ barriers

/** Track limits as one merged mesh of striped racing barriers. */
function buildBarriers(barriers: Barrier[], shadows: boolean): THREE.Mesh {
  const H = 1.05;
  const W = 0.7;
  const parts: THREE.BufferGeometry[] = [];
  for (const b of barriers) {
    if (b.hidden) continue;
    const dx = b.b.x - b.a.x;
    const dz = b.b.z - b.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const g = new THREE.BoxGeometry(len + W, H, W);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (len / 2.2));
    g.rotateY(-Math.atan2(dz, dx));
    g.translate((b.a.x + b.b.x) / 2, H / 2, (b.a.z + b.b.z) / 2);
    parts.push(g);
  }
  const mesh = new THREE.Mesh(
    mergeGeometries(parts),
    new THREE.MeshStandardMaterial({ map: barrierTexture(), roughness: 0.6, emissive: 0x330000, emissiveIntensity: 0.4 }),
  );
  mesh.castShadow = mesh.receiveShadow = shadows;
  return mesh;
}

/**
 * Chevron boards on the outside of every real corner, facing the incoming car:
 * you see which way the road goes before you get there.
 */
function buildCornerSigns(data: TrackData): THREE.Group {
  const g = new THREE.Group();
  const left = chevronTexture();
  const right = chevronTexture();
  right.repeat.x = -1;
  right.offset.x = 1;
  const mats = {
    left: new THREE.MeshBasicMaterial({ map: left, side: THREE.DoubleSide }),
    right: new THREE.MeshBasicMaterial({ map: right, side: THREE.DoubleSide }),
  };
  const postMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
  const r = data.route;
  for (let i = 1; i < r.length - 1; i++) {
    const h1 = Math.atan2(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z);
    const h2 = Math.atan2(r[i + 1].x - r[i].x, r[i + 1].z - r[i].z);
    const turn = wrapAngle(h2 - h1);
    if (Math.abs(turn) < 0.5) continue;
    const f = forwardOf(h1);
    const d = rayToBarrier(r[i], f, data.barriers, 25);
    if (d === undefined) continue;
    const pos = { x: r[i].x + f.x * (d - 0.9), z: r[i].z + f.z * (d - 0.9) };
    const board = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), turn > 0 ? mats.left : mats.right);
    board.position.set(pos.x, 2.1, pos.z);
    board.rotation.y = h1 + Math.PI;
    g.add(board);
    const rt = rightOf(h1);
    for (const s of [-2.4, 2.4]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 2.1, 0.15), postMat);
      post.position.set(pos.x + rt.x * s, 1.05, pos.z + rt.z * s);
      g.add(post);
    }
  }
  return g;
}

function rayToBarrier(o: Vec2, dir: Vec2, barriers: Barrier[], max: number): number | undefined {
  let best: number | undefined;
  for (const b of barriers) {
    const sx = b.b.x - b.a.x;
    const sz = b.b.z - b.a.z;
    const den = dir.x * sz - dir.z * sx;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((b.a.x - o.x) * sz - (b.a.z - o.z) * sx) / den;
    const u = ((b.a.x - o.x) * dir.z - (b.a.z - o.z) * dir.x) / den;
    if (t > 0.5 && t < max && u >= 0 && u <= 1 && (best === undefined || t < best)) best = t;
  }
  return best;
}

// ------------------------------------------------------------------ ramps, pads, gates

function buildRamp(r: Ramp, shadows: boolean): THREE.Mesh {
  const NA = r.kind === 'kicker' ? 14 : 18;
  const NS = r.kind === 'kicker' ? 1 : 8;
  const f = forwardOf(r.heading);
  const rt = rightOf(r.heading);
  const world = (along: number, side: number) => ({
    x: r.center.x + f.x * along + rt.x * side,
    z: r.center.z + f.z * along + rt.z * side,
  });
  const pos: number[] = [];
  const uv: number[] = [];
  const top = (ia: number, is: number) => {
    const u = ia / NA;
    const s = (is / NS - 0.5) * r.width * 0.999;
    const along = (u - 0.5) * r.length * 0.999;
    const p = world(along, s);
    return [p.x, rampHeightAt(r, p.x, p.z) + 0.02, p.z, is / NS, (u * r.length) / 4];
  };
  const pushTri = (a: number[], b: number[], c: number[]) => {
    for (const v of [a, b, c]) {
      pos.push(v[0], v[1], v[2]);
      uv.push(v[3], v[4]);
    }
  };
  for (let ia = 0; ia < NA; ia++) {
    for (let is = 0; is < NS; is++) {
      const a = top(ia, is), b = top(ia + 1, is), c = top(ia + 1, is + 1), d = top(ia, is + 1);
      pushTri(a, c, b);
      pushTri(a, d, c);
    }
  }
  // Side skirts and the kicker's back wall.
  const down = (v: number[]) => [v[0], 0, v[2], v[3], v[4]];
  for (let ia = 0; ia < NA; ia++) {
    for (const is of [0, NS]) {
      const a = top(ia, is), b = top(ia + 1, is);
      if (is === 0) {
        pushTri(a, b, down(b));
        pushTri(a, down(b), down(a));
      } else {
        pushTri(a, down(b), b);
        pushTri(a, down(a), down(b));
      }
    }
  }
  if (r.kind === 'kicker') {
    for (let is = 0; is < NS; is++) {
      const a = top(NA, is), b = top(NA, is + 1);
      pushTri(a, b, down(b));
      pushTri(a, down(b), down(a));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const mat =
    r.kind === 'kicker'
      ? new THREE.MeshStandardMaterial({ map: rampTexture(), roughness: 0.6, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ color: 0xc9a66b, roughness: 0.95, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = mesh.receiveShadow = shadows;
  return mesh;
}

function buildPads(data: TrackData, world: TrackWorld, tex: THREE.Texture): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.95 });
  for (const p of data.boostPads) {
    const geo = new THREE.PlaneGeometry(p.width, p.length);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(p.center.x, world.groundHeight(p.center.x, p.center.z, false) + 0.09, p.center.z);
    mesh.rotation.y = p.heading;
    g.add(mesh);
  }
  return g;
}

function buildGate(gate: Gate, isFinish: boolean, parent: THREE.Group): GateVisual {
  const H = 7.5;
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.5, metalness: 0.4 });
  const mat = isFinish
    ? new THREE.MeshStandardMaterial({ map: checkerTexture(), emissive: 0xffffff, emissiveIntensity: 0.25 })
    : new THREE.MeshStandardMaterial({ color: 0x0a2a44, emissive: 0x18c8ff, emissiveIntensity: 1.2 });
  const g = new THREE.Group();
  const span = Math.hypot(gate.b.x - gate.a.x, gate.b.z - gate.a.z);
  for (const p of [gate.a, gate.b]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.7, H, 0.7), pillarMat);
    pillar.position.set(p.x, H / 2, p.z);
    pillar.castShadow = true;
    g.add(pillar);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 0.7, 1.4, 0.5), mat);
  beam.position.set((gate.a.x + gate.b.x) / 2, H - 0.3, (gate.a.z + gate.b.z) / 2);
  beam.rotation.y = -Math.atan2(gate.b.z - gate.a.z, gate.b.x - gate.a.x);
  if (isFinish && mat.map) mat.map.repeat.set(Math.round(span / 4), 1);
  g.add(beam);
  parent.add(g);
  return { beam, material: mat };
}

function buildStartArch(data: TrackData, parent: THREE.Group): void {
  const f = forwardOf(data.start.heading);
  const r = rightOf(data.start.heading);
  const c = { x: data.start.pos.x + f.x * 6, z: data.start.pos.z + f.z * 6 };
  const half = 9;
  const gate: Gate = {
    a: { x: c.x - r.x * half, z: c.z - r.z * half },
    b: { x: c.x + r.x * half, z: c.z + r.z * half },
  };
  const vis = buildGate(gate, true, parent);
  vis.material.emissiveIntensity = 0.1;
  // checkered start line on the road
  const geo = new THREE.PlaneGeometry(half * 2, 1.6);
  geo.rotateX(-Math.PI / 2);
  const tex = checkerTexture();
  tex.repeat.set(4, 0.4);
  const line = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex }));
  line.position.set(c.x, 0.085, c.z);
  line.rotation.y = data.start.heading;
  parent.add(line);
}
