import { quantizeInput } from '../domain/car/CarInput';
import type { CarEvent } from '../domain/car/CarState';
import { lerp, wrapAngle } from '../domain/math/vec';
import { RaceSimulation, ticksToMs, TICK_RATE, type RaceCommand } from '../domain/race/RaceSimulation';
import { Replay, ReplayRecorder } from '../domain/replay/Replay';
import { medalFor, type MedalName } from '../domain/track/TrackData';
import type { TrackWorld } from '../domain/track/TrackWorld';
import { EventBus } from './EventBus';
import type { RecordStore, StoredRecord } from './ports';
import { ReferenceBot } from './ReferenceBot';

export type GamePhase = 'menu' | 'countdown' | 'racing' | 'finished';

export interface GameEvents extends Record<string, unknown> {
  phase: GamePhase;
  countdown: number; // 3, 2, 1, 0 (= GO)
  checkpoint: { index: number; total: number; timeMs: number; diffMs?: number };
  finish: { timeMs: number; medal: MedalName; bestMs?: number; isNewBest: boolean; diffMs?: number };
  respawn: undefined;
  car: CarEvent;
}

/** Device-agnostic input port. Adapters: keyboard, touch, gamepad. */
export interface InputSource {
  read(): RaceCommand;
  /** True once per press of the "restart run" action. */
  consumeRestart(): boolean;
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const COUNTDOWN_TICKS = Math.round(TICK_RATE * 1.8);

/**
 * Application service: orchestrates a session (menu → countdown → racing → finished),
 * wires player input, recording, ghosts and records. Pure TypeScript, no DOM, no Three.js.
 */
export class Game {
  readonly events = new EventBus<GameEvents>();
  phase: GamePhase = 'menu';
  sim!: RaceSimulation;
  ghost?: RaceSimulation;
  best?: StoredRecord;

  /** Last command the player sent (for brake lights, audio...). */
  lastCommand: RaceCommand = { throttle: 0, steer: 0, pitch: 0, drift: false, boost: false, jump: false, respawn: false };
  private recorder = new ReplayRecorder();
  private ghostReplay?: Replay;
  private countdown = 0;
  private bot!: ReferenceBot;
  private prevPlayer: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  private prevGhost: Pose = { x: 0, y: 0, z: 0, yaw: 0 };

  constructor(
    readonly world: TrackWorld,
    private readonly input: InputSource,
    private readonly records: RecordStore,
  ) {
    this.best = records.getBest(world.data.id);
    this.startAttract();
  }

  /** Menu background: the reference bot drives the track. */
  private startAttract(): void {
    this.sim = new RaceSimulation(this.world);
    this.bot = new ReferenceBot(this.world.data.route, 1.15);
    this.ghost = undefined;
    this.snapshot();
  }

  showMenu(): void {
    this.setPhase('menu');
    this.startAttract();
  }

  /** Instant restart, Trackmania style. */
  restart(): void {
    this.input.consumeRestart(); // drop any stale restart press
    this.sim = new RaceSimulation(this.world);
    this.recorder = new ReplayRecorder();
    this.ghostReplay = this.best ? Replay.fromBase64(this.best.replay) : undefined;
    this.ghost = this.ghostReplay ? new RaceSimulation(this.world) : undefined;
    this.countdown = COUNTDOWN_TICKS;
    this.snapshot();
    this.setPhase('countdown');
    this.events.emit('countdown', 3);
  }

  /** One fixed-timestep tick (1 / TICK_RATE seconds). */
  tick(): void {
    this.snapshot();

    if (this.phase === 'menu') {
      this.sim.step(this.bot.command(this.sim));
      if (this.sim.finished && this.sim.car.vel.x ** 2 + this.sim.car.vel.z ** 2 < 4) this.startAttract();
      return;
    }

    if (this.input.consumeRestart()) {
      this.restart();
      return;
    }

    if (this.phase === 'countdown') {
      this.countdown--;
      const third = COUNTDOWN_TICKS / 3;
      if (this.countdown > 0 && this.countdown % Math.round(third) === 0) {
        this.events.emit('countdown', Math.ceil(this.countdown / third));
      }
      if (this.countdown <= 0) {
        this.events.emit('countdown', 0);
        this.setPhase('racing');
      }
      return;
    }

    const raw = this.input.read();
    // Quantize BEFORE simulating so the live run and its replay see identical inputs.
    const cmd: RaceCommand = { ...quantizeInput(raw), respawn: raw.respawn };
    this.lastCommand = cmd;
    if (this.phase === 'racing') this.recorder.record(cmd);
    this.sim.step(cmd);

    for (const e of this.sim.car.events) this.events.emit('car', e);
    for (const e of this.sim.events) {
      if (e.type === 'checkpoint') {
        const timeMs = ticksToMs(e.tick);
        const bestSplit = this.best?.splitsMs[e.index];
        this.events.emit('checkpoint', {
          index: e.index,
          total: this.sim.gateCount - 1,
          timeMs,
          diffMs: bestSplit !== undefined ? timeMs - bestSplit : undefined,
        });
      } else if (e.type === 'finish') {
        this.onFinish();
      } else if (e.type === 'respawn') {
        this.events.emit('respawn', undefined);
      }
    }

    if (this.ghost && this.ghostReplay) {
      const t = this.ghost.tick;
      if (t < this.ghostReplay.ticks) this.ghost.step(this.ghostReplay.commandAt(t));
      else this.ghost.step({ throttle: 0, steer: 0, pitch: 0, drift: false, boost: false, jump: false, respawn: false });
    }
  }

  private onFinish(): void {
    const timeMs = ticksToMs(this.sim.tick);
    const prev = this.best;
    const isNewBest = !prev || timeMs < prev.timeMs;
    if (isNewBest) {
      this.best = {
        timeMs,
        splitsMs: this.sim.splits.map(ticksToMs),
        replay: this.recorder.toReplay().toBase64(),
      };
      this.records.saveBest(this.world.data.id, this.best);
    }
    this.setPhase('finished');
    this.events.emit('finish', {
      timeMs,
      medal: medalFor(timeMs, this.world.data.medals),
      bestMs: prev?.timeMs,
      isNewBest,
      diffMs: prev ? timeMs - prev.timeMs : undefined,
    });
  }

  /** Elapsed race time for the HUD. */
  get raceTimeMs(): number {
    if (this.phase === 'countdown' || this.phase === 'menu') return 0;
    return ticksToMs(this.sim.finished ? this.sim.splits[this.sim.splits.length - 1] : this.sim.tick);
  }

  /** Interpolated poses between the last two ticks, for smooth rendering at any refresh rate. */
  playerPose(alpha: number): Pose {
    return interpolate(this.prevPlayer, this.sim, alpha);
  }

  ghostPose(alpha: number): Pose | undefined {
    return this.ghost ? interpolate(this.prevGhost, this.ghost, alpha) : undefined;
  }

  private snapshot(): void {
    copyPose(this.prevPlayer, this.sim);
    if (this.ghost) copyPose(this.prevGhost, this.ghost);
  }

  private setPhase(p: GamePhase): void {
    this.phase = p;
    this.events.emit('phase', p);
  }
}

function copyPose(out: Pose, sim: RaceSimulation): void {
  out.x = sim.car.pos.x;
  out.y = sim.car.pos.y;
  out.z = sim.car.pos.z;
  out.yaw = sim.car.yaw;
}

function interpolate(prev: Pose, sim: RaceSimulation, a: number): Pose {
  const c = sim.car;
  // Large jumps (respawn) are not interpolated.
  if (Math.abs(c.pos.x - prev.x) + Math.abs(c.pos.z - prev.z) > 5) return { x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: c.yaw };
  return {
    x: lerp(prev.x, c.pos.x, a),
    y: lerp(prev.y, c.pos.y, a),
    z: lerp(prev.z, c.pos.z, a),
    yaw: prev.yaw + wrapAngle(c.yaw - prev.yaw) * a,
  };
}
