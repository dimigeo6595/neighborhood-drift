import { DT } from '../domain/race/RaceSimulation';

/**
 * Fixed-timestep loop with an accumulator ("Fix Your Timestep").
 * Physics always advances in exact DT steps; rendering happens once per display frame
 * and interpolates between the last two physics states (alpha in 0..1).
 * The scheduler (requestAnimationFrame) is injected by the caller, so this stays testable.
 */
export class FixedStepLoop {
  private accumulator = 0;
  private last = -1;

  constructor(
    private readonly tick: () => void,
    private readonly render: (alpha: number, frameDt: number) => void,
  ) {}

  frame(nowMs: number): void {
    if (this.last < 0) this.last = nowMs;
    // Clamp long frames (tab switch, debugger) to avoid a "spiral of death".
    const frameDt = Math.min(0.1, (nowMs - this.last) / 1000);
    this.last = nowMs;
    this.accumulator += frameDt;
    let steps = 0;
    while (this.accumulator >= DT && steps < 12) {
      this.tick();
      this.accumulator -= DT;
      steps++;
    }
    if (steps === 12) this.accumulator = 0;
    this.render(this.accumulator / DT, frameDt);
  }
}
