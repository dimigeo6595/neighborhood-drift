/**
 * Every number that defines the "feel" of the car lives here.
 * Arcade handling is not realism; it is a set of tunable parameters.
 * Units: meters, seconds, radians. 1 m/s = 3.6 km/h.
 */
export interface CarConfig {
  // Engine
  maxSpeed: number;
  boostMaxSpeed: number;
  hardMaxSpeed: number;
  acceleration: number;
  brakeDecel: number;
  reverseMaxSpeed: number;
  rollingDrag: number;
  airDrag: number;

  // Steering & grip
  maxYawRate: number;
  highSpeedSteerReduction: number;
  grip: number;
  driftGrip: number;
  gripRecoveryTime: number;
  driftYawRate: number;
  driftMinSpeed: number;
  maxSlipAngle: number;

  // Boost
  boostAccel: number;
  boostConsumption: number;
  boostFromDrift: number;
  startBoost: number;
  turboPadTime: number;
  turboAccel: number;
  turboKick: number;
  miniTurboMinDrift: number;
  miniTurboTime: number;

  // Air
  gravity: number;
  jumpImpulse: number;
  doubleJumpImpulse: number;
  flipImpulse: number;
  flipDuration: number;
  flipWindow: number;
  airYawRate: number;
  airPitchRate: number;
  airRollRate: number;
  badLandingAngle: number;
  badLandingSpeedFactor: number;
  airLevelRate: number;
  landingAssistHeight: number;

  // Body
  stepHeight: number;
  wallBounce: number;
  wallFriction: number;
  halfLength: number;
  halfWidth: number;
}

export const DEFAULT_CAR: Readonly<CarConfig> = Object.freeze({
  maxSpeed: 52,
  boostMaxSpeed: 68,
  hardMaxSpeed: 85,
  acceleration: 25,
  brakeDecel: 42,
  reverseMaxSpeed: 14,
  rollingDrag: 0.18,
  airDrag: 0.02,

  maxYawRate: 2.5,
  highSpeedSteerReduction: 0.5,
  grip: 13,
  driftGrip: 1.6,
  gripRecoveryTime: 0.35,
  driftYawRate: 1.85,
  driftMinSpeed: 11,
  maxSlipAngle: 1.15,

  boostAccel: 30,
  boostConsumption: 30,
  boostFromDrift: 0.55,
  startBoost: 34,
  turboPadTime: 1.3,
  turboAccel: 32,
  turboKick: 10,
  miniTurboMinDrift: 0.9,
  miniTurboTime: 0.55,

  gravity: 24,
  jumpImpulse: 10,
  doubleJumpImpulse: 8,
  flipImpulse: 11,
  flipDuration: 0.55,
  flipWindow: 1.5,
  airYawRate: 2.8,
  airPitchRate: 3.2,
  airRollRate: 4.2,
  badLandingAngle: 1.5,
  badLandingSpeedFactor: 0.8,
  airLevelRate: 2.6,
  landingAssistHeight: 5,

  stepHeight: 0.6,
  wallBounce: 0.25,
  wallFriction: 0.9,
  halfLength: 2.0,
  halfWidth: 0.95,
});
