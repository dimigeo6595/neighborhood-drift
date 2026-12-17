import { v3, type Vec2, type Vec3 } from '../math/vec';

/**
 * Domain events raised during a physics step. The simulation never plays sounds or
 * spawns particles itself; it only reports what happened, and other layers react.
 */
export type CarEvent =
  | { type: 'jump' }
  | { type: 'doubleJump' }
  | { type: 'flip' }
  | { type: 'land'; impact: number; clean: boolean }
  | { type: 'wallHit'; impact: number }
  | { type: 'turboPad' }
  | { type: 'driftEnd'; duration: number; score: number; miniTurbo: boolean };

/** Plain mutable state of the car. Behavior lives in CarPhysics (state/behavior separation). */
export interface CarState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  yawRate: number;

  grounded: boolean;
  airTime: number;
  jumpsUsed: number;
  prevJump: boolean;

  /** Visual-only flip rotation, applied on top of pitch/roll. */
  flipTime: number;
  flipPitch: number;
  flipRoll: number;
  flipDirX: number; // local: +1 right
  flipDirZ: number; // local: +1 forward

  boost: number; // 0..100
  boosting: boolean;
  turboTime: number;

  drifting: boolean;
  driftDir: number;
  driftTime: number;
  driftScore: number;
  gripBlend: number; // 0 = drift grip, 1 = full grip

  /** Lateral slip speed (m/s), used for smoke and skid marks. */
  slip: number;
  onTurboPad: boolean;

  // Visual helpers
  wheelSpin: number;
  steerAngle: number;

  events: CarEvent[];
}

export function createCarState(pos: Vec2, heading: number, startBoost: number): CarState {
  return {
    pos: v3(pos.x, 0, pos.z),
    vel: v3(),
    yaw: heading,
    pitch: 0,
    roll: 0,
    yawRate: 0,
    grounded: true,
    airTime: 0,
    jumpsUsed: 0,
    prevJump: false,
    flipTime: 0,
    flipPitch: 0,
    flipRoll: 0,
    flipDirX: 0,
    flipDirZ: 0,
    boost: startBoost,
    boosting: false,
    turboTime: 0,
    drifting: false,
    driftDir: 0,
    driftTime: 0,
    driftScore: 0,
    gripBlend: 1,
    slip: 0,
    onTurboPad: false,
    wheelSpin: 0,
    steerAngle: 0,
    events: [],
  };
}

export const speedOf = (s: CarState): number => Math.hypot(s.vel.x, s.vel.z);
