import { DT } from '../../domain/race/RaceSimulation';

/**
 * Turns digital steering (keys, ◀ ▶ buttons) into smooth analog steering.
 * Tapping gives a small correction, holding builds up to full lock in ~0.18 s,
 * and letting go re-centres quickly. This is what makes keyboard / touch
 * steering feel precise instead of twitchy.
 *
 * Called once per physics tick, so it advances by the fixed DT.
 */
export class SteeringFilter {
  private value = 0;

  constructor(
    private readonly pressRate = 5.5,
    private readonly releaseRate = 10,
  ) {}

  update(target: number): number {
    const v = this.value;
    // Moving away from centre uses the press rate; returning (or reversing) uses the release rate.
    const rate = target !== 0 && Math.sign(target) === Math.sign(v || target) && Math.abs(target) > Math.abs(v) ? this.pressRate : this.releaseRate;
    const step = rate * DT;
    this.value = v < target ? Math.min(target, v + step) : Math.max(target, v - step);
    return this.value;
  }
}
