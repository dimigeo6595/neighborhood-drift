import { describe, expect, it } from 'vitest';
import { CarPhysics } from '../src/domain/car/CarPhysics';
import { createCarState, speedOf } from '../src/domain/car/CarState';
import { NEUTRAL_INPUT, type CarInput } from '../src/domain/car/CarInput';
import { TrackWorld } from '../src/domain/track/TrackWorld';
import type { TrackData } from '../src/domain/track/TrackData';
import { DT } from '../src/domain/race/RaceSimulation';

/** An empty flat test arena, optionally with extra objects. */
function arena(extra: Partial<TrackData> = {}): TrackWorld {
  return new TrackWorld({
    id: 'test',
    name: 'test',
    subtitle: '',
    start: { pos: { x: 0, z: 0 }, heading: 0 },
    route: [],
    gates: [],
    roads: [],
    buildings: [],
    ramps: [],
    boostPads: [],
    barriers: [],
    trees: [],
    bounds: { minX: -2000, maxX: 2000, minZ: -2000, maxZ: 2000 },
    medals: { author: 0, gold: 0, silver: 0, bronze: 0 },
    ...extra,
  });
}

const input = (i: Partial<CarInput>): CarInput => ({ ...NEUTRAL_INPUT, ...i });

function run(world: TrackWorld, seconds: number, i: CarInput | ((t: number) => CarInput)) {
  const physics = new CarPhysics();
  const car = createCarState({ x: 0, z: 0 }, 0, 0);
  const ticks = Math.round(seconds / DT);
  const events: string[] = [];
  for (let t = 0; t < ticks; t++) {
    physics.step(car, typeof i === 'function' ? i(t * DT) : i, world, DT);
    events.push(...car.events.map((e) => e.type));
  }
  return { car, events };
}

describe('CarPhysics', () => {
  it('accelerates forward (+Z at yaw 0) and approaches top speed', () => {
    const { car } = run(arena(), 8, input({ throttle: 1 }));
    expect(car.pos.z).toBeGreaterThan(150);
    expect(Math.abs(car.pos.x)).toBeLessThan(0.01);
    expect(speedOf(car)).toBeGreaterThan(40);
    expect(speedOf(car)).toBeLessThanOrEqual(52.5);
  });

  it('steering right turns the car to the right (towards -X when heading +Z)', () => {
    const { car } = run(arena(), 3, (t) => input({ throttle: 1, steer: t > 1 ? 1 : 0 }));
    expect(car.pos.x).toBeLessThan(-5);
  });

  it('drifting creates slip, earns boost and ends with an event', () => {
    const { car, events } = run(arena(), 5, (t) =>
      input({ throttle: 1, steer: t > 2 && t < 4 ? 1 : 0, drift: t > 2 && t < 4 }),
    );
    expect(car.boost).toBeGreaterThan(5);
    expect(events).toContain('driftEnd');
  });

  it('jumps and lands back on the ground', () => {
    const { car, events } = run(arena(), 3, (t) => input({ jump: t > 0.5 && t < 0.6 }));
    expect(events).toContain('jump');
    expect(events).toContain('land');
    expect(car.grounded).toBe(true);
    expect(car.pos.y).toBe(0);
  });

  it('a kicker launches the car into the air', () => {
    const world = arena({
      ramps: [{ kind: 'kicker', center: { x: 0, z: 120 }, heading: 0, length: 15, width: 8, height: 2.6 }],
    });
    let maxY = 0;
    run(world, 6, () => input({ throttle: 1 }));
    const physics = new CarPhysics();
    const car = createCarState({ x: 0, z: 0 }, 0, 0);
    for (let t = 0; t < 6 / DT; t++) {
      physics.step(car, input({ throttle: 1 }), world, DT);
      maxY = Math.max(maxY, car.pos.y);
    }
    expect(maxY).toBeGreaterThan(4);
  });

  it('kicker jumps land clean without any air input (landing assist)', () => {
    const world = arena({
      ramps: [{ kind: 'kicker', center: { x: 0, z: 120 }, heading: 0, length: 17, width: 9, height: 3.2 }],
    });
    const physics = new CarPhysics();
    const car = createCarState({ x: 0, z: 0 }, 0, 100);
    const lands: boolean[] = [];
    for (let t = 0; t < 8 / DT; t++) {
      physics.step(car, input({ throttle: 1, boost: t * DT > 2 }), world, DT);
      for (const e of car.events) if (e.type === 'land') lands.push(e.clean);
    }
    expect(lands.length).toBeGreaterThan(0);
    expect(lands.every(Boolean)).toBe(true);
  });

  it('a sloppy jump with accidental pitch still lands clean', () => {
    const { events } = run(arena(), 3, (t) => input({ throttle: 1, jump: t > 0.5 && t < 0.6, pitch: t > 0.6 && t < 0.9 ? 1 : 0 }));
    expect(events).toContain('land');
    const physics = new CarPhysics();
    const car = createCarState({ x: 0, z: 0 }, 0, 0);
    let clean = true;
    for (let t = 0; t < 3 / DT; t++) {
      const time = t * DT;
      physics.step(car, input({ throttle: 1, jump: time > 0.5 && time < 0.6, pitch: time > 0.6 && time < 0.9 ? 1 : 0 }), arena(), DT);
      for (const e of car.events) if (e.type === 'land') clean = clean && e.clean;
    }
    expect(clean).toBe(true);
  });

  it('never gets pinned: gas + steer against a wall slides the car off it', () => {
    const world = arena({ barriers: [{ a: { x: -200, z: 60 }, b: { x: 200, z: 60 } }] });
    // Hit the wall head-on at full gas, then keep gas and steer left (+X when heading +Z).
    const { car } = run(world, 9, (t) => input({ throttle: 1, steer: t > 3 ? -1 : 0 }));
    expect(car.pos.z).toBeLessThan(60);
    expect(Math.abs(car.pos.x)).toBeGreaterThan(20);
    expect(speedOf(car)).toBeGreaterThan(8);
  });

  it('grazing a barrier at speed keeps most of the speed (walls are not sticky)', () => {
    const world = arena({ barriers: [{ a: { x: -5, z: -500 }, b: { x: -5, z: 2000 } }] });
    const physics = new CarPhysics();
    const car = createCarState({ x: -3, z: 0 }, 0, 0);
    car.vel.z = 40;
    car.yaw = -0.12; // nose angled slightly into the barrier on the -X side (to the right)
    for (let t = 0; t < 1 / DT; t++) physics.step(car, input({ throttle: 1 }), world, DT);
    expect(speedOf(car)).toBeGreaterThan(34);
  });

  it('can turn from standstill with gas pressed', () => {
    const { car } = run(arena(), 1, input({ throttle: 1, steer: 1 }));
    expect(Math.abs(car.yaw)).toBeGreaterThan(0.3);
  });

  it('barriers stop the car, even at top speed (no tunnelling)', () => {
    const world = arena({ barriers: [{ a: { x: -30, z: 200 }, b: { x: 30, z: 200 } }] });
    const { car } = run(world, 8, input({ throttle: 1, boost: true }));
    expect(car.pos.z).toBeLessThan(200);
  });

  it('buildings are solid walls', () => {
    const world = arena({
      buildings: [
        {
          footprint: [
            { x: -20, z: 50 },
            { x: 20, z: 50 },
            { x: 20, z: 70 },
            { x: -20, z: 70 },
          ],
          height: 15,
          style: 0,
        },
      ],
    });
    const { car, events } = run(world, 5, input({ throttle: 1 }));
    expect(car.pos.z).toBeLessThan(50);
    expect(events).toContain('wallHit');
  });
});
