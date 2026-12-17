import { describe, expect, it } from 'vitest';
import { generateNeighborhood } from '../src/infrastructure/tracks/ProceduralNeighborhoodSource';
import { TrackWorld } from '../src/domain/track/TrackWorld';
import { RaceSimulation, ticksToMs } from '../src/domain/race/RaceSimulation';
import { ReferenceBot } from '../src/application/ReferenceBot';
import { ReplayRecorder } from '../src/domain/replay/Replay';
import { quantizeInput } from '../src/domain/car/CarInput';

const data = generateNeighborhood(6595);

function botRun(skill: number) {
  const world = new TrackWorld(data);
  const sim = new RaceSimulation(world);
  const bot = new ReferenceBot(data.route, skill);
  const rec = new ReplayRecorder();
  for (let i = 0; i < 120 * 150 && !sim.finished; i++) {
    const cmd = { ...quantizeInput(bot.command(sim)), respawn: false };
    rec.record(cmd);
    sim.step(cmd);
  }
  return { sim, replay: rec.toReplay() };
}

describe('Procedural neighbourhood track', () => {
  it('is generated deterministically from its seed', () => {
    expect(generateNeighborhood(6595)).toEqual(data);
  });

  it('start position is on the open road', () => {
    const world = new TrackWorld(data);
    expect(world.groundHeight(data.start.pos.x, data.start.pos.z)).toBe(0);
  });

  it('is finishable by the reference bot through every checkpoint', () => {
    const { sim } = botRun(1);
    console.log(
      'bot time',
      ticksToMs(sim.tick),
      'splits',
      sim.splits.map(ticksToMs),
      'gate',
      sim.nextGate,
      '/',
      sim.gateCount,
    );
    expect(sim.finished).toBe(true);
    expect(sim.splits.length).toBe(data.gates.length);
  });

  it('replays deterministically: the ghost finishes on the exact same tick', () => {
    const { sim, replay } = botRun(1);
    const ghost = new RaceSimulation(new TrackWorld(data));
    for (let t = 0; t < replay.ticks; t++) ghost.step(replay.commandAt(t));
    expect(ghost.finished).toBe(true);
    expect(ghost.tick).toBe(sim.tick);
    expect(ghost.car.pos).toEqual(sim.car.pos);
  });

  it('replay survives base64 round-trip (storage format)', () => {
    const { replay } = botRun(1);
    const back = (replay.constructor as typeof import('../src/domain/replay/Replay').Replay).fromBase64(
      replay.toBase64(),
    );
    expect(back.data).toEqual(replay.data);
  });
});

describe('medal calibration', () => {
  it('a boosting bot beats bronze; medals are ordered', () => {
    const slow = botRun(1);
    const fast = botRun(1.15);
    console.log('bot times', ticksToMs(slow.sim.tick), ticksToMs(fast.sim.tick), fast.sim.finished);
    const m = data.medals;
    expect(m.author).toBeLessThan(m.gold);
    expect(m.gold).toBeLessThan(m.silver);
    expect(m.silver).toBeLessThan(m.bronze);
    expect(ticksToMs(slow.sim.tick)).toBeLessThan(m.bronze);
  });
});
