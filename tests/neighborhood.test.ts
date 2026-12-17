import { describe, expect, it } from 'vitest';
import data from '../src/data/tracks/plateia-makrygianni.json';
import type { TrackData } from '../src/domain/track/TrackData';
import { TrackWorld } from '../src/domain/track/TrackWorld';
import { RaceSimulation } from '../src/domain/race/RaceSimulation';
import { ReferenceBot } from '../src/application/ReferenceBot';
import { wrapAngle } from '../src/domain/math/vec';

const track = data as unknown as TrackData;

describe('Πλατεία Μακρυγιάννη (real neighbourhood)', () => {
  it('is finishable by the reference bot', () => {
    const sim = new RaceSimulation(new TrackWorld(track));
    const bot = new ReferenceBot(track.route, 1);
    for (let i = 0; i < 120 * 120 && !sim.finished; i++) sim.step(bot.command(sim));
    expect(sim.finished).toBe(true);
  });

  it('a first-timer who never brakes still gets through the first corner', () => {
    const sim = new RaceSimulation(new TrackWorld(track));
    const bot = new ReferenceBot(track.route, 1);
    for (let i = 0; i < 120 * 15 && sim.nextGate === 0; i++) {
      const cmd = bot.command(sim);
      // full gas all the way into the corner, no drift
      sim.step({ ...cmd, throttle: cmd.throttle < 0 && Math.hypot(sim.car.vel.x, sim.car.vel.z) > 3 ? 1 : cmd.throttle, drift: false });
    }
    expect(sim.nextGate).toBeGreaterThan(0); // reached checkpoint 1
  });
});
