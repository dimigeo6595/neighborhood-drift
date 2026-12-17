import type { InputSource } from '../../application/Game';
import type { RaceCommand } from '../../domain/race/RaceSimulation';
import { SteeringFilter } from './SteeringFilter';

type ButtonName = 'left' | 'right' | 'gas' | 'brake' | 'drift' | 'boost' | 'jump';

/**
 * On-screen touch controls.
 *
 * Left thumb:  ◀ ▶ (digital, smoothed into analog steering).
 * Right thumb: GAS, BRAKE, and DRIFT / BOOST / JUMP, which also keep the gas on,
 * so one thumb can rock between them without ever lifting off the throttle.
 *
 * Each pad tracks its pointers and hit-tests on every move, so you can slide
 * a thumb from one button to the next (no lift needed).
 */
export class TouchInput implements InputSource {
  readonly root: HTMLElement;
  private readonly held = new Map<number, ButtonName>();
  private readonly buttons = new Map<ButtonName, HTMLElement>();
  private readonly steering = new SteeringFilter();
  private respawn = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'touch';
    this.root.innerHTML = `
      <div class="pad pad-left">
        <div class="tb tb-left" data-b="left"><span>◀</span></div>
        <div class="tb tb-right" data-b="right"><span>▶</span></div>
      </div>
      <div class="pad pad-right">
        <div class="tb tb-jump" data-b="jump"><span>JUMP</span></div>
        <div class="tb tb-drift" data-b="drift"><span>DRIFT</span></div>
        <div class="tb tb-boost" data-b="boost"><span>BOOST</span></div>
        <div class="tb tb-brake" data-b="brake"><span>ΦΡΕΝΟ</span></div>
        <div class="tb tb-gas" data-b="gas"><span>ΓΚΑΖΙ</span></div>
      </div>`;
    parent.appendChild(this.root);
    for (const el of this.root.querySelectorAll<HTMLElement>('.tb')) this.buttons.set(el.dataset.b as ButtonName, el);

    for (const pad of this.root.querySelectorAll<HTMLElement>('.pad')) {
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        pad.setPointerCapture(e.pointerId);
        this.track(e);
      });
      pad.addEventListener('pointermove', (e) => {
        if (pad.hasPointerCapture(e.pointerId)) this.track(e);
      });
      const end = (e: PointerEvent) => {
        this.held.delete(e.pointerId);
        this.refresh();
      };
      pad.addEventListener('pointerup', end);
      pad.addEventListener('pointercancel', end);
      pad.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  private track(e: PointerEvent): void {
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.tb');
    const name = target?.dataset.b as ButtonName | undefined;
    const prev = this.held.get(e.pointerId);
    if (name) this.held.set(e.pointerId, name);
    else this.held.delete(e.pointerId);
    if (name && name !== prev) navigator.vibrate?.(6);
    this.refresh();
  }

  private refresh(): void {
    const active = new Set(this.held.values());
    for (const [name, el] of this.buttons) el.classList.toggle('on', active.has(name));
  }

  private isHeld(name: ButtonName): boolean {
    for (const v of this.held.values()) if (v === name) return true;
    return false;
  }

  /** Wired to the HUD's on-screen respawn button. */
  pressRespawn(down: boolean): void {
    this.respawn = down;
  }

  read(): RaceCommand {
    const brake = this.isHeld('brake');
    const drift = this.isHeld('drift');
    const boost = this.isHeld('boost');
    const jump = this.isHeld('jump');
    const gas = this.isHeld('gas') || drift || boost || jump;
    const target = (this.isHeld('right') ? 1 : 0) - (this.isHeld('left') ? 1 : 0);
    return {
      throttle: brake ? -1 : gas ? 1 : 0,
      steer: this.steering.update(target),
      pitch: 0,
      drift,
      boost,
      jump,
      respawn: this.respawn,
    };
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  /** Restart is a HUD button; nothing to consume here. */
  consumeRestart(): boolean {
    return false;
  }
}
