/**
 * One tick of player intent, independent of the device that produced it
 * (keyboard, touch, gamepad, or a recorded ghost).
 */
export interface CarInput {
  /** -1 (brake / reverse) .. 1 (full throttle) */
  throttle: number;
  /** -1 (left) .. 1 (right) */
  steer: number;
  /** Air pitch / flip direction: +1 = stick forward (nose down), -1 = stick back. */
  pitch: number;
  drift: boolean;
  boost: boolean;
  jump: boolean;
}

export const NEUTRAL_INPUT: Readonly<CarInput> = Object.freeze({
  throttle: 0,
  steer: 0,
  pitch: 0,
  drift: false,
  boost: false,
  jump: false,
});

/**
 * Inputs are quantized to bytes. This keeps ghost recordings tiny AND guarantees
 * that the live run and its replay see bit-identical inputs (determinism).
 */
export function quantizeInput(i: CarInput): CarInput {
  return {
    throttle: Math.round(i.throttle * 100) / 100,
    steer: Math.round(i.steer * 100) / 100,
    pitch: Math.round(i.pitch * 100) / 100,
    drift: i.drift,
    boost: i.boost,
    jump: i.jump,
  };
}

export const INPUT_BYTES = 4;

/** Packs an input into 4 bytes: throttle, steer, pitch, flags. */
export function encodeInput(i: CarInput, out: Uint8Array, offset: number): void {
  out[offset] = Math.round(i.throttle * 100) + 100;
  out[offset + 1] = Math.round(i.steer * 100) + 100;
  out[offset + 2] = Math.round(i.pitch * 100) + 100;
  out[offset + 3] = (i.drift ? 1 : 0) | (i.boost ? 2 : 0) | (i.jump ? 4 : 0);
}

export function decodeInput(buf: Uint8Array, offset: number): CarInput {
  const flags = buf[offset + 3];
  return {
    throttle: (buf[offset] - 100) / 100,
    steer: (buf[offset + 1] - 100) / 100,
    pitch: (buf[offset + 2] - 100) / 100,
    drift: (flags & 1) !== 0,
    boost: (flags & 2) !== 0,
    jump: (flags & 4) !== 0,
  };
}
