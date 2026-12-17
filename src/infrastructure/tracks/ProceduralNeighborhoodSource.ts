import type { TrackSource } from '../../application/ports';
import { createRng, forwardOf, rightOf, type Vec2 } from '../../domain/math/vec';
import type { BoostPad, Building, Gate, Ramp, Road, TrackData } from '../../domain/track/TrackData';

/**
 * Generates an Athens-like neighbourhood: a slightly irregular street grid,
 * blocks lined with polykatoikies (3–7 floors), sidewalk bitter-orange trees,
 * a square with a kiosk, and a sprint route with kickers, bumps and turbo pads.
 *
 * It is a placeholder for the real neighbourhood: an OpenStreetMap adapter will
 * implement the same TrackSource port and nothing else in the game has to change.
 */
export class ProceduralNeighborhoodSource implements TrackSource {
  constructor(private readonly seed = 6595) {}

  async load(): Promise<TrackData> {
    return generateNeighborhood(this.seed);
  }
}

const COLS = 8;
const ROWS = 7;
const MAJOR_COL = 5;
const MAJOR_ROW = 1;
const SIDEWALK = 2.6;
const LOT_DEPTH = 15;

/** Route as street-grid intersections [col, row]. */
const ROUTE: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [5, 1],
  [5, 3],
  [3, 3],
  [3, 5],
  [6, 5],
  [6, 2],
];

/** Special blocks, addressed by the street indices at their south-west corner. */
const SQUARE_BLOCK = [3, 3] as const;
const PARK_BLOCK = [1, 1] as const;

export function generateNeighborhood(seed: number): TrackData {
  const rng = createRng(seed);
  const colWidth = (i: number) => (i === MAJOR_COL ? 16 : 10);
  const rowWidth = (j: number) => (j === MAJOR_ROW ? 16 : 10);

  // Street centerlines, with irregular block sizes like a real neighbourhood.
  const xs: number[] = [0];
  for (let i = 1; i < COLS; i++) xs.push(xs[i - 1] + 74 + rng() * 22);
  const zs: number[] = [0];
  for (let j = 1; j < ROWS; j++) zs.push(zs[j - 1] + 66 + rng() * 20);

  const minX = xs[0] - 90;
  const maxX = xs[COLS - 1] + 90;
  const minZ = zs[0] - 90;
  const maxZ = zs[ROWS - 1] + 90;

  const roads: Road[] = [];
  for (let i = 0; i < COLS; i++) {
    roads.push({ points: [{ x: xs[i], z: minZ }, { x: xs[i], z: maxZ }], width: colWidth(i), major: i === MAJOR_COL });
  }
  for (let j = 0; j < ROWS; j++) {
    roads.push({ points: [{ x: minX, z: zs[j] }, { x: maxX, z: zs[j] }], width: rowWidth(j), major: j === MAJOR_ROW });
  }

  // Blocks, including an outer ring outside the drivable area so the city doesn't just end.
  const xLines = [minX - 30, ...xs, maxX + 30];
  const zLines = [minZ - 30, ...zs, maxZ + 30];
  const xWidth = (k: number) => (k === 0 || k === xLines.length - 1 ? 10 : colWidth(k - 1));
  const zWidth = (k: number) => (k === 0 || k === zLines.length - 1 ? 10 : rowWidth(k - 1));

  const buildings: Building[] = [];
  const trees: Vec2[] = [];
  for (let bi = 0; bi < xLines.length - 1; bi++) {
    for (let bj = 0; bj < zLines.length - 1; bj++) {
      const x0 = xLines[bi] + xWidth(bi) / 2 + SIDEWALK;
      const x1 = xLines[bi + 1] - xWidth(bi + 1) / 2 - SIDEWALK;
      const z0 = zLines[bj] + zWidth(bj) / 2 + SIDEWALK;
      const z1 = zLines[bj + 1] - zWidth(bj + 1) / 2 - SIDEWALK;
      const col = bi - 1;
      const row = bj - 1;
      if (col === SQUARE_BLOCK[0] && row === SQUARE_BLOCK[1]) {
        buildSquare(x0, x1, z0, z1, buildings, trees, rng);
      } else if (col === PARK_BLOCK[0] && row === PARK_BLOCK[1]) {
        buildPark(x0, x1, z0, z1, trees, rng);
      } else {
        fillBlock(x0, x1, z0, z1, buildings, rng);
      }
    }
  }

  // Sidewalk trees (nerantzies), kept away from intersections.
  for (let i = 0; i < COLS; i++) {
    for (const side of [-1, 1]) {
      const x = xs[i] + side * (colWidth(i) / 2 + 1.3);
      for (let z = minZ + 10; z < maxZ - 10; z += 15) {
        if (rng() < 0.55 && !nearCrossing(z, zs, rowWidth)) trees.push({ x, z: z + rng() * 4 });
      }
    }
  }
  for (let j = 0; j < ROWS; j++) {
    for (const side of [-1, 1]) {
      const z = zs[j] + side * (rowWidth(j) / 2 + 1.3);
      for (let x = minX + 10; x < maxX - 10; x += 15) {
        if (rng() < 0.55 && !nearCrossing(x, xs, colWidth)) trees.push({ x: x + rng() * 4, z });
      }
    }
  }

  // The route.
  const pts = ROUTE.map(([c, r]) => ({ x: xs[c], z: zs[r] }));
  const width = (k: number) => {
    const [c0, r0] = ROUTE[k];
    const [c1] = ROUTE[k + 1];
    return c0 === c1 ? colWidth(c0) : rowWidth(r0);
  };
  const along = (k: number, t: number): Vec2 => ({
    x: pts[k].x + (pts[k + 1].x - pts[k].x) * t,
    z: pts[k].z + (pts[k + 1].z - pts[k].z) * t,
  });
  const headingOf = (k: number) => Math.atan2(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z);
  const gate = (k: number, t: number): Gate => {
    const c = along(k, t);
    const r = rightOf(headingOf(k));
    const half = width(k) / 2 + SIDEWALK + 0.5;
    return { a: { x: c.x - r.x * half, z: c.z - r.z * half }, b: { x: c.x + r.x * half, z: c.z + r.z * half } };
  };
  const ramp = (k: number, t: number, kind: Ramp['kind'], height: number, length: number, w = 8): Ramp => ({
    kind,
    center: along(k, t),
    heading: headingOf(k),
    length,
    width: w,
    height,
  });
  const pad = (k: number, t: number): BoostPad => ({ center: along(k, t), heading: headingOf(k), length: 8, width: 6 });

  const ramps: Ramp[] = [
    ramp(0, 0.6, 'kicker', 2.6, 15, 9),
    ramp(2, 0.3, 'bump', 1.3, 11, 10),
    ramp(2, 0.62, 'bump', 1.3, 11, 10),
    ramp(4, 0.3, 'kicker', 3.2, 17, 9),
    ramp(5, 0.38, 'bump', 1.6, 12, 10),
    // Freestyle kicker in the square, for fun.
    {
      kind: 'kicker',
      center: { x: (xs[3] + xs[4]) / 2, z: (zs[3] + zs[4]) / 2 - 12 },
      heading: 0,
      length: 14,
      width: 7,
      height: 3,
    },
  ];
  const boostPads: BoostPad[] = [pad(0, 0.3), pad(3, 0.2), pad(4, 0.62), pad(5, 0.62)];
  const gates: Gate[] = [gate(0, 0.86), gate(1, 0.55), gate(2, 0.88), gate(3, 0.55), gate(4, 0.78), gate(5, 0.9)];

  const startHeading = headingOf(0);
  const f = forwardOf(startHeading);

  return {
    id: `procedural-${seed}`,
    name: 'Γειτονιά Sprint',
    subtitle: 'Προσωρινή γειτονιά · η δική σου έρχεται από OpenStreetMap',
    start: { pos: { x: pts[0].x + f.x * 14, z: pts[0].z + f.z * 14 }, heading: startHeading },
    route: [...pts.slice(0, -1), along(5, 0.95)],
    gates,
    roads,
    buildings,
    ramps,
    boostPads,
    trees,
    bounds: {
      minX: xs[0] - colWidth(0) / 2 - 1,
      maxX: xs[COLS - 1] + colWidth(COLS - 1) / 2 + 1,
      minZ: zs[0] - rowWidth(0) / 2 - 1,
      maxZ: zs[ROWS - 1] + rowWidth(ROWS - 1) / 2 + 1,
    },
    // Calibrated against the reference bot (see tests/track.test.ts).
    medals: { author: 31000, gold: 34000, silver: 38500, bronze: 45000 },
  };
}

function nearCrossing(v: number, lines: number[], widthOf: (i: number) => number): boolean {
  return lines.some((l, i) => Math.abs(v - l) < widthOf(i) / 2 + SIDEWALK + 3);
}

const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
  { x: x0, z: z0 },
  { x: x1, z: z0 },
  { x: x1, z: z1 },
  { x: x0, z: z1 },
];

/** Typical Athenian polykatoikia: ground floor + 2..6 floors. */
function polykatoikiaHeight(rng: () => number): number {
  const floors = 2 + Math.floor(rng() * 5);
  return 3.6 + floors * 3.1;
}

/** Lines the block perimeter with attached buildings of varying height (and the odd empty lot). */
function fillBlock(x0: number, x1: number, z0: number, z1: number, out: Building[], rng: () => number): void {
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < 6 || d < 6) return;

  const addLots = (ax: number, az: number, bx: number, bz: number, alongX: boolean) => {
    const len = alongX ? bx - ax : bz - az;
    let pos = 0;
    while (pos < len - 4) {
      let size = 11 + rng() * 9;
      if (len - (pos + size) < 7) size = len - pos;
      if (rng() > 0.07) {
        const h = polykatoikiaHeight(rng);
        const style = Math.floor(rng() * 6);
        const fp = alongX ? rect(ax + pos, az, ax + pos + size, bz) : rect(ax, az + pos, bx, az + pos + size);
        out.push({ footprint: fp, height: h, style });
      }
      pos += size;
    }
  };

  const depth = Math.min(LOT_DEPTH, w / 2, d / 2);
  addLots(x0, z0, x1, z0 + depth, true); // south row
  addLots(x0, z1 - depth, x1, z1, true); // north row
  if (d - 2 * depth > 6) {
    addLots(x0, z0 + depth, x0 + depth, z1 - depth, false); // west column
    addLots(x1 - depth, z0 + depth, x1, z1 - depth, false); // east column
  }
}

function buildSquare(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  buildings: Building[],
  trees: Vec2[],
  rng: () => number,
): void {
  // The kiosk (periptero) on the corner: small, but you WILL hit it.
  buildings.push({ footprint: rect(x0 + 6, z1 - 9, x0 + 9, z1 - 6), height: 2.8, style: 6 });
  for (let i = 0; i < 14; i++) {
    const x = x0 + 8 + rng() * (x1 - x0 - 16);
    const z = z0 + 8 + rng() * (z1 - z0 - 16);
    const cx = (x0 + x1) / 2;
    if (Math.abs(x - cx) < 9) continue; // keep the kicker runway clear
    trees.push({ x, z });
  }
}

function buildPark(x0: number, x1: number, z0: number, z1: number, trees: Vec2[], rng: () => number): void {
  for (let i = 0; i < 40; i++) {
    trees.push({ x: x0 + 3 + rng() * (x1 - x0 - 6), z: z0 + 3 + rng() * (z1 - z0 - 6) });
  }
}
