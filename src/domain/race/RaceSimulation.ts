import type { CarConfig } from '../car/CarConfig';
import type { CarInput } from '../car/CarInput';
import { CarPhysics } from '../car/CarPhysics';
import { createCarState, type CarState } from '../car/CarState';
import { segmentsIntersect, type Vec2 } from '../math/vec';
import type { TrackWorld } from '../track/TrackWorld';

/** Physics runs at a fixed 120 Hz regardless of the display refresh rate. */
export const TICK_RATE = 120;
export const DT = 1 / TICK_RATE;
export const ticksToMs = (ticks: number): number => Math.round((ticks * 1000) / TICK_RATE);

/** Everything the player can do in one tick. Also exactly what a replay stores. */
export interface RaceCommand extends CarInput {
  /** Trackmania-style: jump back to the last checkpoint (the clock keeps running). */
  respawn: boolean;
}

export type RaceEvent =
  | { type: 'checkpoint'; index: number; tick: number }
  | { type: 'finish'; tick: number }
  | { type: 'respawn' };

interface Pose {
  pos: Vec2;
  y: number;
  heading: number;
}

/**
 * One run on one track: the car + the rules (gates, timing, respawn).
 * The player's run and every ghost are instances of this same class,
 * which guarantees a ghost behaves exactly like the run it was recorded from.
 */
export class RaceSimulation {
  readonly car: CarState;
  readonly physics: CarPhysics;
  readonly events: RaceEvent[] = [];
  /** Tick at which each gate was crossed. */
  readonly splits: number[] = [];
  tick = 0;
  nextGate = 0;
  finished = false;
  private respawnPose: Pose;
  private prevRespawn = false;

  constructor(
    readonly world: TrackWorld,
    config?: CarConfig,
  ) {
    this.physics = new CarPhysics(config);
    const start = world.data.start;
    this.car = createCarState(start.pos, start.heading, this.physics.cfg.startBoost);
    this.car.pos.y = world.groundHeight(start.pos.x, start.pos.z);
    this.respawnPose = { pos: { ...start.pos }, y: this.car.pos.y, heading: start.heading };
  }

  get gateCount(): number {
    return this.world.data.gates.length;
  }

  step(cmd: RaceCommand): void {
    this.events.length = 0;
    if (this.finished) {
      // After the finish the car coasts to a stop; the clock is frozen.
      this.physics.step(this.car, { ...cmd, throttle: -0.3, boost: false, jump: false }, this.world, DT);
      return;
    }

    const respawnPressed = cmd.respawn && !this.prevRespawn;
    this.prevRespawn = cmd.respawn;
    if (respawnPressed) this.respawn();

    const before = { x: this.car.pos.x, z: this.car.pos.z };
    this.physics.step(this.car, cmd, this.world, DT);
    this.tick++;
    this.checkGates(before, { x: this.car.pos.x, z: this.car.pos.z });
  }

  private checkGates(from: Vec2, to: Vec2): void {
    const gates = this.world.data.gates;
    const gate = gates[this.nextGate];
    if (!gate || !segmentsIntersect(from, to, gate.a, gate.b)) return;

    this.splits.push(this.tick);
    const isFinish = this.nextGate === gates.length - 1;
    if (isFinish) {
      this.finished = true;
      this.events.push({ type: 'finish', tick: this.tick });
    } else {
      this.events.push({ type: 'checkpoint', index: this.nextGate, tick: this.tick });
      this.respawnPose = {
        pos: { x: (gate.a.x + gate.b.x) / 2, z: (gate.a.z + gate.b.z) / 2 },
        y: this.world.groundHeight((gate.a.x + gate.b.x) / 2, (gate.a.z + gate.b.z) / 2),
        heading: this.car.yaw,
      };
    }
    this.nextGate++;
  }

  private respawn(): void {
    const keepBoost = this.car.boost;
    const fresh = createCarState(this.respawnPose.pos, this.respawnPose.heading, keepBoost);
    fresh.pos.y = this.respawnPose.y;
    fresh.prevJump = true; // do not trigger a jump on the respawn tick
    Object.assign(this.car, fresh);
    this.events.push({ type: 'respawn' });
  }
}
