import { approach, clamp, forwardOf, lerp, rightOf, wrapAngle, type Vec2 } from '../math/vec';
import type { TrackWorld } from '../track/TrackWorld';
import { DEFAULT_CAR, type CarConfig } from './CarConfig';
import type { CarInput } from './CarInput';
import type { CarState } from './CarState';

/** Local sample points of the car body (side, forward) used for wall detection. */
const BODY_SAMPLES: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
  [1, 0.8],
  [-1, 0.8],
  [1, -0.8],
  [-1, -0.8],
];

/** How far the car may "fall" per tick and still be considered stuck to the ground. */
const GROUND_SNAP = 0.3;
/** Allowed rise per meter of body length before a sample counts as a wall (lets ramps through). */
const SLOPE_TOLERANCE = 0.6;

/**
 * Arcade car simulation.
 *
 * Deterministic by design: no randomness, no clock reads, fixed dt.
 * Given the same initial state and the same inputs it produces the same result,
 * which is what makes input-based ghosts and replays possible.
 */
export class CarPhysics {
  constructor(readonly cfg: CarConfig = DEFAULT_CAR) {}

  step(s: CarState, input: CarInput, world: TrackWorld, dt: number): void {
    s.events.length = 0;
    const jumpPressed = input.jump && !s.prevJump;
    s.prevJump = input.jump;

    if (s.grounded) this.groundControl(s, input, world, dt);
    else this.airControl(s, input, world, dt);

    if (jumpPressed) this.jump(s, input);
    this.applyBoost(s, input, dt);
    this.moveHorizontal(s, world, dt);
    this.moveVertical(s, world, dt);
    this.updateVisuals(s, input, dt);
  }

  // ---------------------------------------------------------------- ground

  private groundControl(s: CarState, input: CarInput, world: TrackWorld, dt: number): void {
    const c = this.cfg;

    // 1. Steering (rotate the heading first, then let grip pull the velocity along).
    let f = forwardOf(s.yaw);
    const vFwdBefore = s.vel.x * f.x + s.vel.z * f.z;
    this.updateDriftState(s, input, vFwdBefore);

    let targetYawRate: number;
    if (s.drifting) {
      targetYawRate = -(s.driftDir * 0.95 + input.steer * 0.75) * c.driftYawRate;
    } else {
      const speed = Math.abs(vFwdBefore);
      // Arcade rule: with gas or brake pressed you can always turn, even from standstill
      // (e.g. nose against a barrier) — otherwise you'd be stuck.
      const steerSpeed = Math.max(speed, Math.abs(input.throttle) * 7);
      const speedFactor =
        clamp(steerSpeed / 7, 0, 1) * (1 - c.highSpeedSteerReduction * clamp(speed / c.maxSpeed, 0, 1));
      const reverse = vFwdBefore < -0.5 || (Math.abs(vFwdBefore) <= 0.5 && input.throttle < 0) ? -1 : 1;
      targetYawRate = -input.steer * c.maxYawRate * speedFactor * reverse;
    }
    s.yawRate = approach(s.yawRate, targetYawRate, s.drifting ? 7 : 14, dt);
    s.yaw = wrapAngle(s.yaw + s.yawRate * dt);

    // 2. Decompose velocity in the new car frame.
    f = forwardOf(s.yaw);
    const r = rightOf(s.yaw);
    let vF = s.vel.x * f.x + s.vel.z * f.z;
    let vR = s.vel.x * r.x + s.vel.z * r.z;

    // 3. Lateral grip. Drifting lowers it; after a drift it recovers over time.
    s.gripBlend = s.drifting
      ? approach(s.gripBlend, 0, 14, dt)
      : Math.min(1, s.gripBlend + dt / c.gripRecoveryTime);
    const grip = lerp(c.driftGrip, c.grip, s.gripBlend);
    const vRAfter = vR * Math.exp(-grip * dt);
    if (s.drifting) vF += Math.abs(vR - vRAfter) * 0.35; // drifts keep momentum
    vR = vRAfter;

    // Arcade assist: never slide past the max slip angle (no spin-outs).
    const maxLateral = Math.tan(c.maxSlipAngle) * Math.max(vF, 0);
    if (s.drifting && Math.abs(vR) > maxLateral) {
      vR = Math.sign(vR) * maxLateral;
      s.yawRate *= 0.85;
    }

    // 4. Engine, brakes, drag.
    const fast = s.boosting || s.turboTime > 0;
    const vMax = fast ? c.boostMaxSpeed : c.maxSpeed;
    const t = input.throttle;
    if (t > 0) {
      if (vF < 0) vF = Math.min(0, vF + c.brakeDecel * t * dt);
      else if (vF < vMax) {
        const curve = Math.pow(1 - clamp(vF / vMax, 0, 1), 0.7);
        vF += c.acceleration * t * curve * (s.drifting ? 0.85 : 1) * dt;
      }
    } else if (t < 0) {
      if (vF > 0.5) vF = Math.max(0, vF + c.brakeDecel * t * (s.drifting ? 0.2 : 1) * dt);
      else vF = Math.max(-c.reverseMaxSpeed, vF + c.acceleration * 0.6 * t * dt);
    }
    vF -= vF * c.rollingDrag * dt;
    if (vF > vMax) vF = approach(vF, vMax, fast ? 0.2 : 0.9, dt);

    // 5. Turbo pads.
    const pad = world.boostPadAt(s.pos.x, s.pos.z);
    if (pad && !s.onTurboPad) {
      s.turboTime = c.turboPadTime;
      vF = Math.min(c.hardMaxSpeed, Math.max(vF, 0) + c.turboKick);
      s.events.push({ type: 'turboPad' });
    }
    s.onTurboPad = pad !== undefined;
    if (s.turboTime > 0) {
      if (vF < c.boostMaxSpeed) vF += c.turboAccel * dt;
      s.turboTime = Math.max(0, s.turboTime - dt);
    }

    // 6. Drift scoring: the more angle and speed, the more boost you earn.
    if (s.drifting) {
      const slipAngle = Math.abs(Math.atan2(vR, Math.max(Math.abs(vF), 0.1)));
      const gain = slipAngle * Math.abs(vF) * dt;
      s.driftTime += dt;
      s.driftScore += gain * 10;
      s.boost = Math.min(100, s.boost + gain * c.boostFromDrift);
    }

    s.vel.x = f.x * vF + r.x * vR;
    s.vel.z = f.z * vF + r.z * vR;
    s.slip = Math.abs(vR);

    // 7. Align body with the ground slope.
    const { pitch, roll } = this.groundTilt(world, s.pos.x, s.pos.z, s.yaw);
    s.pitch = approach(s.pitch, pitch, 18, dt);
    s.roll = approach(s.roll, roll, 18, dt);
  }

  private updateDriftState(s: CarState, input: CarInput, vF: number): void {
    const c = this.cfg;
    // Handbrake drift, or Trackmania-style brake drift at speed.
    const wantsDrift = input.drift || (input.throttle < -0.5 && vF > 20);
    if (!s.drifting && wantsDrift && vF > c.driftMinSpeed && Math.abs(input.steer) > 0.3) {
      s.drifting = true;
      s.driftDir = Math.sign(input.steer);
      s.driftTime = 0;
      s.driftScore = 0;
    } else if (s.drifting && (!wantsDrift || vF < c.driftMinSpeed * 0.6)) {
      this.endDrift(s);
    }
  }

  private endDrift(s: CarState): void {
    if (!s.drifting) return;
    const miniTurbo = s.driftTime >= this.cfg.miniTurboMinDrift;
    if (miniTurbo) s.turboTime = Math.max(s.turboTime, this.cfg.miniTurboTime);
    s.events.push({ type: 'driftEnd', duration: s.driftTime, score: Math.round(s.driftScore), miniTurbo });
    s.drifting = false;
    s.driftDir = 0;
  }

  // ---------------------------------------------------------------- air

  private airControl(s: CarState, input: CarInput, world: TrackWorld, dt: number): void {
    const c = this.cfg;
    s.airTime += dt;
    s.slip = 0;
    if (input.drift) {
      // Air roll (Rocket League style): drift button + steer.
      s.roll -= input.steer * c.airRollRate * dt;
      s.yawRate = approach(s.yawRate, 0, 6, dt);
    } else {
      s.yawRate = approach(s.yawRate, -input.steer * c.airYawRate, 8, dt);
    }
    s.yaw = wrapAngle(s.yaw + s.yawRate * dt);
    s.pitch -= input.pitch * c.airPitchRate * dt;

    // Trackmania-style stabilization: without trick input the car levels itself.
    if (Math.abs(input.pitch) < 0.1) s.pitch = approach(s.pitch, 0, c.airLevelRate, dt);
    if (!input.drift) s.roll = approach(s.roll, 0, c.airLevelRate * 1.3, dt);

    // Landing assist: when coming down close to the ground, line the wheels up with it,
    // so a normal jump always lands clean. Deliberate tricks still win (input overrides).
    const height = s.pos.y - world.groundHeight(s.pos.x, s.pos.z, false);
    if (s.vel.y < 0 && height < c.landingAssistHeight && s.flipTime <= 0) {
      const tilt = this.groundTilt(world, s.pos.x, s.pos.z, s.yaw);
      const strength = Math.abs(input.pitch) > 0.1 || input.drift ? 2 : 9;
      s.pitch = wrapAngle(s.pitch + wrapAngle(tilt.pitch - s.pitch) * (1 - Math.exp(-strength * dt)));
      s.roll = wrapAngle(s.roll + wrapAngle(tilt.roll - s.roll) * (1 - Math.exp(-strength * dt)));
    }
    s.pitch = wrapAngle(s.pitch);
    s.roll = wrapAngle(s.roll);
    s.vel.x -= s.vel.x * c.airDrag * dt;
    s.vel.z -= s.vel.z * c.airDrag * dt;
  }

  private jump(s: CarState, input: CarInput): void {
    const c = this.cfg;
    if (s.grounded) {
      this.endDrift(s);
      s.vel.y += c.jumpImpulse;
      s.grounded = false;
      s.jumpsUsed = 1;
      s.airTime = 0;
      s.events.push({ type: 'jump' });
      return;
    }
    if (s.jumpsUsed !== 1 || s.airTime > c.flipWindow) return;
    s.jumpsUsed = 2;

    const dx = input.steer;
    const dz = input.pitch;
    const mag = Math.hypot(dx, dz);
    if (mag > 0.35) {
      // Dodge / flip: an impulse in the stick direction.
      const lx = dx / mag;
      const lz = dz / mag;
      const f = forwardOf(s.yaw);
      const r = rightOf(s.yaw);
      s.vel.x += (f.x * lz + r.x * lx) * c.flipImpulse;
      s.vel.z += (f.z * lz + r.z * lx) * c.flipImpulse;
      s.vel.y = Math.max(s.vel.y, 1.5);
      s.flipTime = c.flipDuration;
      s.flipDirX = lx;
      s.flipDirZ = lz;
      s.events.push({ type: 'flip' });
    } else {
      s.vel.y = Math.max(s.vel.y, 0) + c.doubleJumpImpulse;
      s.events.push({ type: 'doubleJump' });
    }
  }

  // ---------------------------------------------------------------- boost

  private applyBoost(s: CarState, input: CarInput, dt: number): void {
    const c = this.cfg;
    s.boosting = input.boost && s.boost > 0;
    if (!s.boosting) return;
    s.boost = Math.max(0, s.boost - c.boostConsumption * dt);

    const cp = Math.cos(s.pitch);
    const fx = Math.sin(s.yaw) * cp;
    const fz = Math.cos(s.yaw) * cp;
    const fy = Math.sin(s.pitch);
    if (s.grounded) {
      const vF = s.vel.x * Math.sin(s.yaw) + s.vel.z * Math.cos(s.yaw);
      if (vF < c.boostMaxSpeed) {
        s.vel.x += fx * c.boostAccel * dt;
        s.vel.z += fz * c.boostAccel * dt;
      }
    } else {
      // In the air boost pushes along the nose, including up: that is how aerials work.
      s.vel.x += fx * c.boostAccel * dt;
      s.vel.y += fy * c.boostAccel * dt;
      s.vel.z += fz * c.boostAccel * dt;
    }
    const h = Math.hypot(s.vel.x, s.vel.z);
    if (h > c.hardMaxSpeed) {
      s.vel.x *= c.hardMaxSpeed / h;
      s.vel.z *= c.hardMaxSpeed / h;
    }
  }

  // ---------------------------------------------------------------- movement & collision

  private moveHorizontal(s: CarState, world: TrackWorld, dt: number): void {
    this.depenetrate(s, world);
    const nx = s.pos.x + s.vel.x * dt;
    const nz = s.pos.z + s.vel.z * dt;
    const from = { x: s.pos.x, z: s.pos.z };
    if (!this.isBlocked(s, world, nx, nz) && !world.crossesBarrier(from, { x: nx, z: nz })) {
      s.pos.x = nx;
      s.pos.z = nz;
      return;
    }

    // Hit a wall: reflect the velocity off the estimated wall normal, then try to slide.
    let n = this.wallNormal(s, world, nx, nz);
    let vn = s.vel.x * n.x + s.vel.z * n.z;
    if (vn >= 0) {
      // We can't move but the normal says we're not moving into anything: never let
      // the car freeze. Treat it as a head-on contact against the direction of travel.
      const sp = Math.hypot(s.vel.x, s.vel.z) || 1;
      n = { x: -s.vel.x / sp, z: -s.vel.z / sp };
      vn = -sp;
    }
    if (vn < 0) {
      const c = this.cfg;
      const speed = Math.hypot(s.vel.x, s.vel.z) || 1;
      // How square the hit is: 0 = grazing, 1 = head-on.
      const square = Math.min(1, -vn / speed);
      // Grazing contacts just slide (no bounce); real hits bounce off.
      const bounce = square > 0.3 ? c.wallBounce : 0;
      s.vel.x -= (1 + bounce) * vn * n.x;
      s.vel.z -= (1 + bounce) * vn * n.z;
      // Friction grows with the square of the impact angle: grazing a barrier costs almost
      // nothing (Trackmania-style smooth walls), a head-on hit costs a lot.
      const keep = 1 - (1 - c.wallFriction) * square * square;
      s.vel.x *= keep;
      s.vel.z *= keep;
      if (-vn > 3) s.events.push({ type: 'wallHit', impact: -vn });
      if (square > 0.35) this.endDrift(s);
      // Turn the car along the wall so it slides off instead of getting pinned.
      // Head-on, the player's steering decides which way.
      if (s.grounded) {
        const f = forwardOf(s.yaw);
        let tx = -n.z;
        let tz = n.x;
        const along = f.x * tx + f.z * tz;
        const r = rightOf(s.yaw);
        const steerPick = s.steerAngle * (r.x * tx + r.z * tz);
        if (along < -0.25 || (Math.abs(along) <= 0.25 && steerPick < 0)) {
          tx = -tx;
          tz = -tz;
        }
        const target = Math.atan2(tx, tz);
        // Shallow contact: line the car up with the wall right away so it stops rubbing.
        const rate = square < 0.3 ? 0.6 : 0.18;
        s.yaw = wrapAngle(s.yaw + wrapAngle(target - s.yaw) * rate);
        s.yawRate *= 0.5;
      }
    }
    const sx = s.pos.x + s.vel.x * dt;
    const sz = s.pos.z + s.vel.z * dt;
    if (!this.isBlocked(s, world, sx, sz) && !world.crossesBarrier(from, { x: sx, z: sz })) {
      s.pos.x = sx;
      s.pos.z = sz;
    } else if (!this.isBlocked(s, world, s.pos.x + n.x * 0.06, s.pos.z + n.z * 0.06)) {
      // Grazing contact (e.g. riding along the side of a ramp): ease away from it.
      s.pos.x += n.x * 0.06;
      s.pos.z += n.z * 0.06;
    }
  }

  /**
   * Rotating next to a wall can push a corner of the body inside it.
   * Push the car out along the wall normal until it is free again.
   */
  private depenetrate(s: CarState, world: TrackWorld): void {
    for (let i = 0; i < 40 && this.isBlocked(s, world, s.pos.x, s.pos.z); i++) {
      const n = this.wallNormal(s, world, s.pos.x, s.pos.z);
      s.pos.x += n.x * 0.08;
      s.pos.z += n.z * 0.08;
    }
  }

  private isBlocked(s: CarState, world: TrackWorld, x: number, z: number): boolean {
    const c = this.cfg;
    const f = forwardOf(s.yaw);
    const r = rightOf(s.yaw);
    for (const [ox, oz] of BODY_SAMPLES) {
      const lx = ox * c.halfWidth;
      const lz = oz * c.halfLength;
      const px = x + r.x * lx + f.x * lz;
      const pz = z + r.z * lx + f.z * lz;
      const limit = s.pos.y + c.stepHeight + Math.abs(lz) * SLOPE_TOLERANCE;
      if (world.groundHeight(px, pz) > limit) return true;
    }
    return false;
  }

  private wallNormal(s: CarState, world: TrackWorld, x: number, z: number): Vec2 {
    const c = this.cfg;
    const f = forwardOf(s.yaw);
    const r = rightOf(s.yaw);
    const centre = { x, z };
    let sx = 0;
    let sz = 0;
    let nx = 0;
    let nz = 0;
    for (const [ox, oz] of BODY_SAMPLES) {
      const lx = ox * c.halfWidth;
      const lz = oz * c.halfLength;
      const wx = r.x * lx + f.x * lz;
      const wz = r.z * lx + f.z * lz;
      const limit = s.pos.y + c.stepHeight + Math.abs(lz) * SLOPE_TOLERANCE;
      if (world.groundHeight(x + wx, z + wz) > limit) {
        sx += wx;
        sz += wz;
        // Prefer the true surface normal of whatever we touched.
        const n = world.surfaceNormal(x + wx, z + wz, centre);
        if (n) {
          nx += n.x;
          nz += n.z;
        }
      }
    }
    const ln = Math.hypot(nx, nz);
    if (ln > 1e-6) return { x: nx / ln, z: nz / ln };
    // Fallback: estimate from which body points are blocked.
    let l = Math.hypot(sx, sz);
    if (l < 1e-6) {
      sx = s.vel.x;
      sz = s.vel.z;
      l = Math.hypot(sx, sz) || 1;
    }
    return { x: -sx / l, z: -sz / l };
  }

  private moveVertical(s: CarState, world: TrackWorld, dt: number): void {
    const c = this.cfg;
    if (s.grounded) {
      const g = world.groundHeight(s.pos.x, s.pos.z);
      if (g - s.pos.y > this.cfg.stepHeight + 1) {
        // Safety net: never "climb" a wall in one tick (that would launch the car into orbit).
        s.vel.y = 0;
        return;
      }
      if (g >= s.pos.y - GROUND_SNAP) {
        // Follow the surface; the climb rate becomes vertical speed (kickers launch you).
        s.vel.y = Math.min(25, (g - s.pos.y) / dt);
        s.pos.y = g;
        return;
      }
      // The ground dropped away (end of a kicker, edge of a roof): we are airborne.
      s.grounded = false;
      s.airTime = 0;
      s.jumpsUsed = Math.max(s.jumpsUsed, 1); // allows one more jump/flip, like RL
      this.endDrift(s);
    }

    s.vel.y = Math.max(-80, Math.min(40, s.vel.y - c.gravity * dt));
    s.pos.y += s.vel.y * dt;
    const g = world.groundHeight(s.pos.x, s.pos.z);
    if (s.pos.y > g) return;

    // Landing.
    const impact = -s.vel.y;
    s.pos.y = g;
    s.vel.y = 0;
    s.grounded = true;
    const tilt = this.groundTilt(world, s.pos.x, s.pos.z, s.yaw);
    // Flips are mostly cosmetic: landing mid-flip is fine if the body is upright.
    const clean =
      Math.abs(wrapAngle(s.pitch - tilt.pitch)) < c.badLandingAngle &&
      Math.abs(wrapAngle(s.roll - tilt.roll)) < c.badLandingAngle;
    if (!clean) {
      s.vel.x *= c.badLandingSpeedFactor;
      s.vel.z *= c.badLandingSpeedFactor;
    }
    s.pitch = tilt.pitch;
    s.roll = tilt.roll;
    s.flipTime = 0;
    s.jumpsUsed = 0;
    s.airTime = 0;
    s.events.push({ type: 'land', impact, clean });
  }

  /** Pitch/roll that match the ground slope under the car. */
  private groundTilt(world: TrackWorld, x: number, z: number, yaw: number): { pitch: number; roll: number } {
    const e = 0.8;
    const h0 = world.groundHeight(x, z);
    const sample = (sx: number, sz: number) => {
      const h = world.groundHeight(sx, sz);
      return Math.abs(h - h0) > this.cfg.stepHeight ? h0 : h; // ignore wall edges
    };
    const hx = (sample(x + e, z) - sample(x - e, z)) / (2 * e);
    const hz = (sample(x, z + e) - sample(x, z - e)) / (2 * e);
    const f = forwardOf(yaw);
    const r = rightOf(yaw);
    return {
      pitch: Math.atan(clamp(hx * f.x + hz * f.z, -1.5, 1.5)),
      roll: Math.atan(clamp(hx * r.x + hz * r.z, -1.5, 1.5)),
    };
  }

  private updateVisuals(s: CarState, input: CarInput, dt: number): void {
    const c = this.cfg;
    const vF = s.vel.x * Math.sin(s.yaw) + s.vel.z * Math.cos(s.yaw);
    s.wheelSpin += (vF / 0.36) * dt;
    s.steerAngle = approach(s.steerAngle, input.steer * 0.45, 12, dt);
    if (s.flipTime > 0) {
      s.flipTime = Math.max(0, s.flipTime - dt);
      const p = 1 - s.flipTime / c.flipDuration;
      const eased = p * p * (3 - 2 * p);
      const angle = eased * Math.PI * 2;
      s.flipPitch = -angle * s.flipDirZ;
      s.flipRoll = -angle * s.flipDirX;
    } else {
      s.flipPitch = 0;
      s.flipRoll = 0;
    }
  }
}
