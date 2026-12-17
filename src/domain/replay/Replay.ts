import { decodeInput, encodeInput, INPUT_BYTES } from '../car/CarInput';
import type { RaceCommand } from '../race/RaceSimulation';

const RESPAWN_FLAG = 8;

/**
 * A replay is just the list of commands, one per tick (input recording).
 * Because the simulation is deterministic, re-running the commands reproduces the run.
 * 60 seconds at 120 Hz = 7,200 ticks x 4 bytes = ~28 KB (before base64).
 */
export class ReplayRecorder {
  private buf = new Uint8Array(INPUT_BYTES * 120 * 60);
  private length = 0;

  record(cmd: RaceCommand): void {
    const offset = this.length * INPUT_BYTES;
    if (offset + INPUT_BYTES > this.buf.length) {
      const bigger = new Uint8Array(this.buf.length * 2);
      bigger.set(this.buf);
      this.buf = bigger;
    }
    encodeInput(cmd, this.buf, offset);
    if (cmd.respawn) this.buf[offset + 3] |= RESPAWN_FLAG;
    this.length++;
  }

  get ticks(): number {
    return this.length;
  }

  toReplay(): Replay {
    return new Replay(this.buf.slice(0, this.length * INPUT_BYTES));
  }
}

export class Replay {
  constructor(readonly data: Uint8Array) {}

  get ticks(): number {
    return this.data.length / INPUT_BYTES;
  }

  commandAt(tick: number): RaceCommand {
    const offset = tick * INPUT_BYTES;
    const input = decodeInput(this.data, offset);
    return { ...input, respawn: (this.data[offset + 3] & RESPAWN_FLAG) !== 0 };
  }

  toBase64(): string {
    let s = '';
    for (let i = 0; i < this.data.length; i++) s += String.fromCharCode(this.data[i]);
    return btoa(s);
  }

  static fromBase64(b64: string): Replay {
    const s = atob(b64);
    const data = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) data[i] = s.charCodeAt(i);
    return new Replay(data);
  }
}
