import { clamp, wrapAngle, type Vec2 } from '../domain/math/vec';
import type { RaceCommand, RaceSimulation } from '../domain/race/RaceSimulation';
import { speedOf } from '../domain/car/CarState';

/**
 * A simple autopilot that follows the track's route centerline (pure pursuit).
 * Used by tests (is the track finishable? what are fair medal times?)
 * and as the "attract mode" driver behind the main menu.
 */
export class ReferenceBot {
  private seg = 0;
  private stuckTicks = 0;
  private reverseTicks = 0;

  constructor(
    private readonly route: readonly Vec2[],
    private readonly skill = 1,
  ) {}

  command(sim: RaceSimulation): RaceCommand {
    const car = sim.car;
    const route = this.route;
    const speed = speedOf(car);

    // Advance along the route when we pass the end of the current segment.
    let t = this.project(car.pos, this.seg);
    while (this.seg < route.length - 2 && t > 1) t = this.project(car.pos, ++this.seg);

    // Pure pursuit: aim at a point some distance ahead on the route.
    const lookahead = 10 + speed * 0.35;
    const aim = this.pointAhead(this.seg, t, lookahead);
    const desired = Math.atan2(aim.x - car.pos.x, aim.z - car.pos.z);
    const diff = wrapAngle(desired - car.yaw);

    // Unstick: if pinned against a wall, back up while counter-steering.
    this.stuckTicks = speed < 2 ? this.stuckTicks + 1 : 0;
    if (this.stuckTicks > 60) {
      this.reverseTicks = 90;
      this.stuckTicks = 0;
    }
    if (this.reverseTicks > 0) {
      this.reverseTicks--;
      return { throttle: -1, steer: clamp(diff * 3, -1, 1), pitch: 0, drift: false, boost: false, jump: false, respawn: false };
    }

    // Brake for the upcoming corner.
    const end = route[this.seg + 1];
    const next = route[this.seg + 2];
    let mustBrake = false;
    if (next) {
      const a1 = heading(route[this.seg], end);
      const a2 = heading(end, next);
      const corner = Math.abs(wrapAngle(a2 - a1));
      const cornerSpeed = corner > 1 ? 21 * this.skill : 60;
      const d = Math.hypot(end.x - car.pos.x, end.z - car.pos.z);
      const brakeDistance = Math.max(0, (speed * speed - cornerSpeed * cornerSpeed) / (2 * 34));
      mustBrake = d < brakeDistance + 8 && speed > cornerSpeed;
    }

    return {
      throttle: mustBrake ? -1 : 1,
      steer: clamp(-diff * 2.4, -1, 1),
      pitch: 0,
      drift: Math.abs(diff) > 0.45 && speed > 16 && !mustBrake,
      boost: this.skill > 1 && Math.abs(diff) < 0.12 && !mustBrake,
      jump: false,
      respawn: false,
    };
  }

  private project(p: { x: number; z: number }, k: number): number {
    const a = this.route[k];
    const b = this.route[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    return ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz);
  }

  private pointAhead(k: number, t: number, distance: number): Vec2 {
    const route = this.route;
    let a = route[k];
    let b = route[k + 1];
    let segLen = Math.hypot(b.x - a.x, b.z - a.z);
    let remaining = clamp(t, 0, 1) * segLen + distance;
    while (remaining > segLen && k < route.length - 2) {
      remaining -= segLen;
      k++;
      a = route[k];
      b = route[k + 1];
      segLen = Math.hypot(b.x - a.x, b.z - a.z);
    }
    const u = Math.min(remaining / segLen, 1.2);
    return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u };
  }
}

const heading = (a: Vec2, b: Vec2) => Math.atan2(b.x - a.x, b.z - a.z);
