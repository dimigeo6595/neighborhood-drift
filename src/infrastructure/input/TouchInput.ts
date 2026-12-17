import type { InputSource } from '../../application/Game';
import type { RaceCommand } from '../../domain/race/RaceSimulation';
import { clamp } from '../../domain/math/vec';

type ButtonName = 'brake' | 'drift' | 'boost' | 'jump';

/**
 * On-screen touch controls.
 * Left half: floating stick (x = steer, y = air pitch / flip direction).
 * Right side: JUMP, BOOST, DRIFT, BRAKE. Throttle is automatic, like most mobile racers.
 * Multi-touch is tracked per pointer id, so you can steer, drift and boost at once.
 */
export class TouchInput implements InputSource {
  readonly root: HTMLElement;
  private readonly held = new Map<number, ButtonName>();
  private stickId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private stick = { x: 0, y: 0 };
  private readonly knob: HTMLElement;
  private readonly base: HTMLElement;
  private restart = false;
  private respawn = false;
  autoThrottle = true;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'touch');
    this.root.innerHTML = `
      <div class="stick-zone"></div>
      <div class="stick-base"><div class="stick-knob"></div></div>
      <div class="btns">
        <button data-b="brake" class="tb tb-brake">BRAKE</button>
        <button data-b="drift" class="tb tb-drift">DRIFT</button>
        <button data-b="boost" class="tb tb-boost">BOOST</button>
        <button data-b="jump" class="tb tb-jump">JUMP</button>
      </div>`;
    parent.appendChild(this.root);
    this.base = this.root.querySelector('.stick-base')!;
    this.knob = this.root.querySelector('.stick-knob')!;
    const zone = this.root.querySelector<HTMLElement>('.stick-zone')!;

    zone.addEventListener('pointerdown', (e) => {
      if (this.stickId !== null) return;
      this.stickId = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.base.style.left = `${e.clientX}px`;
      this.base.style.top = `${e.clientY}px`;
      this.base.classList.add('on');
      this.updateStick(e.clientX, e.clientY);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stickId) this.updateStick(e.clientX, e.clientY);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null;
      this.stick = { x: 0, y: 0 };
      this.knob.style.transform = 'translate(-50%, -50%)';
      this.base.classList.remove('on');
    };
    zone.addEventListener('pointerup', endStick);
    zone.addEventListener('pointercancel', endStick);

    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('.tb')) {
      const name = btn.dataset.b as ButtonName;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        this.held.set(e.pointerId, name);
        btn.classList.add('on');
        navigator.vibrate?.(8);
      });
      const up = (e: PointerEvent) => {
        this.held.delete(e.pointerId);
        if (![...this.held.values()].includes(name)) btn.classList.remove('on');
      };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  private updateStick(x: number, y: number): void {
    const R = 55;
    let dx = x - this.stickOrigin.x;
    let dy = y - this.stickOrigin.y;
    const len = Math.hypot(dx, dy);
    if (len > R) {
      dx *= R / len;
      dy *= R / len;
    }
    // Small dead zone, then a slightly progressive curve for fine steering.
    const shape = (v: number, dead: number) => {
      const a = Math.max(0, Math.abs(v) - dead) / (1 - dead);
      return Math.sign(v) * Math.pow(a, 1.3);
    };
    // Big vertical dead zone: steering should never pitch the car by accident.
    this.stick = { x: shape(dx / R, 0.08), y: shape(-dy / R, 0.4) };
    this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  private isHeld(name: ButtonName): boolean {
    for (const v of this.held.values()) if (v === name) return true;
    return false;
  }

  /** Wired to the HUD's on-screen respawn button. */
  pressRespawn(down: boolean): void {
    this.respawn = down;
  }

  pressRestart(): void {
    this.restart = true;
  }

  read(): RaceCommand {
    const brake = this.isHeld('brake');
    return {
      throttle: brake ? -1 : this.autoThrottle ? 1 : 0,
      steer: clamp(this.stick.x, -1, 1),
      pitch: clamp(this.stick.y, -1, 1),
      drift: this.isHeld('drift'),
      boost: this.isHeld('boost'),
      jump: this.isHeld('jump'),
      respawn: this.respawn,
    };
  }

  /** Touch controls only drive the car when the device is actually touch-capable. */
  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  consumeRestart(): boolean {
    const r = this.restart;
    this.restart = false;
    return r;
  }
}

/** Throttle only applies on touch devices; elsewhere this adapter stays neutral. */
export class TouchInputGate implements InputSource {
  enabled = false;
  constructor(private readonly touch: TouchInput) {}
  read(): RaceCommand {
    const r = this.touch.read();
    if (!this.enabled) r.throttle = 0;
    return r;
  }
  consumeRestart(): boolean {
    return this.touch.consumeRestart();
  }
}

function el(tag: string, cls: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}
