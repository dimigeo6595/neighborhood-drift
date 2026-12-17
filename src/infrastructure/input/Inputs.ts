import type { InputSource } from '../../application/Game';
import type { RaceCommand } from '../../domain/race/RaceSimulation';
import { clamp } from '../../domain/math/vec';
import { SteeringFilter } from './SteeringFilter';

const empty = (): RaceCommand => ({
  throttle: 0,
  steer: 0,
  pitch: 0,
  drift: false,
  boost: false,
  jump: false,
  respawn: false,
});

/**
 * Keyboard adapter.
 * W/↑ gas, S/↓ brake/reverse, A/D ←/→ steer, I/K air pitch,
 * Space jump (W/S + Space in the air = front/back flip), Shift drift (air roll in the air), B/E boost,
 * Enter respawn at checkpoint, R/Backspace restart.
 */
export class KeyboardInput implements InputSource {
  private readonly down = new Set<string>();
  private readonly steering = new SteeringFilter();
  private restart = false;

  constructor(target: Window) {
    target.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'].includes(e.code)) e.preventDefault();
      if (!e.repeat && (e.code === 'KeyR' || e.code === 'Backspace' || e.code === 'Delete')) this.restart = true;
      this.down.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());
  }

  private any(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  read(): RaceCommand {
    const up = this.any('KeyW', 'ArrowUp');
    const back = this.any('KeyS', 'ArrowDown');
    const left = this.any('KeyA', 'ArrowLeft');
    const right = this.any('KeyD', 'ArrowRight');
    return {
      throttle: (up ? 1 : 0) - (back ? 1 : 0),
      steer: this.steering.update((right ? 1 : 0) - (left ? 1 : 0)),
      // Holding gas in the air must NOT tip the nose down (Trackmania habit),
      // so W/S only give a pitch direction together with Space (for flips).
      pitch: this.any('Space') ? (up ? 1 : 0) - (back ? 1 : 0) : (this.any('KeyI') ? 1 : 0) - (this.any('KeyK') ? 1 : 0),
      drift: this.any('ShiftLeft', 'ShiftRight'),
      boost: this.any('KeyB', 'KeyE'),
      jump: this.any('Space'),
      respawn: this.any('Enter', 'NumpadEnter'),
    };
  }

  consumeRestart(): boolean {
    const r = this.restart;
    this.restart = false;
    return r;
  }
}

/** Gamepad adapter (standard mapping): RT gas, LT brake, A jump, B boost, X drift, Y respawn, Start restart. */
export class GamepadInput implements InputSource {
  private prevStart = false;
  private restart = false;

  read(): RaceCommand {
    let pad: Gamepad | null | undefined;
    try {
      // May be blocked by the host page's permissions policy.
      pad = navigator.getGamepads?.().find((p) => p && p.mapping === 'standard');
    } catch {
      return empty();
    }
    if (!pad) return empty();
    const b = (i: number) => pad.buttons[i]?.pressed ?? false;
    const v = (i: number) => pad.buttons[i]?.value ?? 0;
    const dz = (x: number) => (Math.abs(x) < 0.15 ? 0 : x);
    const start = b(9);
    if (start && !this.prevStart) this.restart = true;
    this.prevStart = start;
    return {
      throttle: clamp(v(7) - v(6), -1, 1),
      steer: dz(pad.axes[0] ?? 0),
      pitch: -dz(pad.axes[1] ?? 0),
      drift: b(2) || b(5),
      boost: b(1),
      jump: b(0),
      respawn: b(3),
    };
  }

  consumeRestart(): boolean {
    const r = this.restart;
    this.restart = false;
    return r;
  }
}

/**
 * Merges several devices: analog values take the strongest input, buttons are OR-ed.
 * The game only ever sees one InputSource (Composite pattern).
 */
export class CompositeInput implements InputSource {
  constructor(private readonly sources: InputSource[]) {}

  read(): RaceCommand {
    const out = empty();
    for (const s of this.sources) {
      const r = s.read();
      if (Math.abs(r.throttle) > Math.abs(out.throttle)) out.throttle = r.throttle;
      if (Math.abs(r.steer) > Math.abs(out.steer)) out.steer = r.steer;
      if (Math.abs(r.pitch) > Math.abs(out.pitch)) out.pitch = r.pitch;
      out.drift ||= r.drift;
      out.boost ||= r.boost;
      out.jump ||= r.jump;
      out.respawn ||= r.respawn;
    }
    return out;
  }

  consumeRestart(): boolean {
    let any = false;
    for (const s of this.sources) any = s.consumeRestart() || any;
    return any;
  }
}
