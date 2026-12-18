/**
 * Πλατεία Μακρυγιάννη (Dafni), laid out from street-level and aerial photos:
 *  - a long wedge-shaped park: reddish dirt beds, low box hedges along the edges,
 *    bitter-orange trees by the kerb, tall pines and a cypress in the middle;
 *  - a stone-paved path across it from Πλούτωνος, a paved strip at the south end;
 *  - a fenced playground with benches in the southern half;
 *  - the kiosk (periptero) at the northern tip, globe street lamps all around;
 *  - café parasols and blue planters at the south-east corner;
 *  - recycling bins (blue + green) on the Πλούτωνος pavement.
 * Everything that would end up inside the racing corridor is dropped automatically.
 */
import type { Vec2 } from '../../src/domain/math/vec';
import type { Prop } from '../../src/domain/track/TrackData';
import { rectAt, type SceneContext } from '../../src/infrastructure/tracks/osm/Decorator';

export default function scene(ctx: SceneContext): void {
  const { data, project } = ctx;
  const props: Prop[] = (data.props ??= []);
  const obstacles = (data.obstacles ??= []);
  const areas = (data.areas ??= []);

  // Corners of the square, from OpenStreetMap.
  const A = project(37.9454625, 23.7433799); // north-west tip (Πλούτωνος side)
  const B = project(37.9455127, 23.7434288); // north tip (pedestrian street side)
  const C = project(37.944884, 23.7438559); // south-east corner (Πεντέλης)
  const D = project(37.9447139, 23.7435295); // south-west corner (Πλούτωνος / Παύλου Μελά)

  const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  /** u: 0 = south end … 1 = north tip; v: 0 = Πλούτωνος side … 1 = pedestrian-street side. */
  const P = (u: number, v: number) => lerp(lerp(D, A, u), lerp(C, B, u), v);
  const along = Math.atan2(A.x - D.x, A.z - D.z); // heading of the park's long axis (south → north)
  const across = Math.atan2(C.x - D.x, C.z - D.z);
  const add = (k: Prop['k'], p: Vec2, h = 0, s?: number, c?: number) =>
    props.push({ k, x: r(p.x), z: r(p.z), h: Math.round(h * 1000) / 1000, ...(s !== undefined ? { s } : {}), ...(c !== undefined ? { c } : {}) });

  // Ground: the whole park is dirt beds; paving on top of it.
  areas.push({ kind: 'dirt', polygon: [D, C, B, A] });
  areas.push({ kind: 'stone', polygon: [D, C, P(0.13, 1), P(0.13, 0)] }); // south paved strip
  const pathU = 0.37; // the path from Πλούτωνος (seen at no. 27)
  areas.push({ kind: 'stone', polygon: [P(pathU - 0.025, 0), P(pathU - 0.025, 1), P(pathU + 0.025, 1), P(pathU + 0.025, 0)] });
  areas.push({ kind: 'stone', polygon: [P(0.86, 0), P(0.86, 1), B, A] }); // paved tip around the kiosk

  // Low box hedges along both long edges (gap for the path).
  const hedgeRun = (v: number, u0: number, u1: number) => {
    const a = P(u0, v);
    const b = P(u1, v);
    add('hedge', lerp(a, b, 0.5), Math.atan2(b.x - a.x, b.z - a.z), r(Math.hypot(b.x - a.x, b.z - a.z)));
  };
  hedgeRun(0.06, 0.15, pathU - 0.04);
  hedgeRun(0.06, pathU + 0.04, 0.84);
  hedgeRun(0.9, 0.15, pathU - 0.04);
  hedgeRun(0.9, pathU + 0.04, 0.8);

  // Bitter-orange trees by the Πλούτωνος kerb, more inside; pines, a cypress and a palm.
  for (let u = 0.16; u < 0.84; u += 0.075) if (Math.abs(u - pathU) > 0.04) add('orange', P(u, 0.13), u * 9);
  for (const [u, v] of [[0.3, 0.55], [0.24, 0.78], [0.6, 0.2], [0.8, 0.55], [0.47, 0.82], [0.15, 0.6]]) add('orange', P(u, v), u * 7);
  for (const [u, v, s] of [[0.55, 0.45, 1.1], [0.66, 0.62, 1.25], [0.72, 0.32, 1], [0.47, 0.68, 0.95], [0.6, 0.8, 1.15]]) add('pine', P(u, v), u * 5, s);
  add('cypress', P(0.8, 0.3), 0, 1.1);
  add('palm', P(0.07, 0.22), 0, 1);

  // Fenced playground with benches.
  const pg = P(0.24, 0.48);
  const pgLen = 12;
  const pgWid = 8;
  const corners = rectAt(pg, along, pgLen, pgWid);
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const mid = lerp(a, b, 0.5);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (i === 3) {
      // entrance gap facing the path
      add('fence', lerp(a, b, 0.2), Math.atan2(b.x - a.x, b.z - a.z), r(len * 0.4));
      add('fence', lerp(a, b, 0.8), Math.atan2(b.x - a.x, b.z - a.z), r(len * 0.4));
    } else add('fence', mid, Math.atan2(b.x - a.x, b.z - a.z), r(len));
  }
  add('slide', lerp(pg, P(0.24, 0.3), 0.6), along);
  add('swing', lerp(pg, P(0.3, 0.48), 0.6), across);
  add('spring', lerp(pg, P(0.2, 0.62), 0.5), 0, undefined, 0xe23b2e);
  add('spring', lerp(pg, P(0.2, 0.7), 0.6), 1.2, undefined, 0xf2c12e);
  add('bench', P(pathU - 0.05, 0.35), across);
  add('bench', P(pathU - 0.05, 0.6), across);
  add('bench', P(pathU + 0.05, 0.45), across + Math.PI);
  add('bench', P(0.1, 0.35), along);
  add('bench', P(0.1, 0.62), along);

  // Globe street lamps around the park.
  for (const u of [0.06, 0.25, 0.45, 0.65, 0.85]) add('lamp', P(u, 0.03));
  for (const u of [0.1, 0.5, 0.75]) add('lamp', P(u, 0.97));
  add('lamp', P(0.05, 0.5));

  // The kiosk at the northern tip (solid: you will hit it if you cut the hairpin).
  const kiosk = P(0.9, 0.42);
  if (ctx.corridorClearance(kiosk) > 1.6) {
    add('kiosk', kiosk, along);
    obstacles.push({ footprint: rectAt(kiosk, along, 3.0, 2.2).map(rv), height: 2.7 });
  }

  // Café at the south-east corner: grey-green parasols, tables, blue planters.
  for (const [u, v] of [[0.05, 0.62], [0.08, 0.78], [0.03, 0.88]]) {
    add('parasol', P(u, v), 0, 1, 0x6f8c7a);
    add('table', P(u, v));
  }
  add('planter', P(0.12, 0.93), across, undefined, 0x2f6fb5);
  add('planter', P(0.16, 0.94), across, undefined, 0x2f6fb5);

  // Recycling bins on the Πλούτωνος pavement (blue = recycling, green = general).
  add('bin', P(0.41, -0.06), along, undefined, 0x2a62b8);
  add('bin', P(0.43, -0.06), along, undefined, 0x2e6b3a);
}

const r = (v: number) => Math.round(v * 100) / 100;
const rv = (p: Vec2): Vec2 => ({ x: r(p.x), z: r(p.z) });
