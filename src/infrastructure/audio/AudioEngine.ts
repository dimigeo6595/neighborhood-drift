import type { Game } from '../../application/Game';
import { speedOf } from '../../domain/car/CarState';

/**
 * Fully synthesized sound (Web Audio API): engine with pseudo gears, tire squeal,
 * boost roar, and one-shot effects. No audio files.
 */
export class AudioEngine {
  private ctx?: AudioContext;
  private master!: GainNode;
  private engineOsc!: OscillatorNode;
  private engineOsc2!: OscillatorNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private skidGain!: GainNode;
  private boostGain!: GainNode;
  private muted: boolean;
  private noise?: AudioBuffer;
  private readonly lastShot = new Map<string, number>();

  constructor(
    private readonly game: Game,
    muted: boolean,
  ) {
    this.muted = muted;
    game.events.on('countdown', (n) => this.beep(n === 0 ? 880 : 440, n === 0 ? 0.35 : 0.15, 'square', 0.12));
    game.events.on('checkpoint', (e) => {
      const good = e.diffMs === undefined || e.diffMs <= 0;
      this.beep(good ? 988 : 660, 0.12, 'sine', 0.2);
      setTimeout(() => this.beep(good ? 1318 : 523, 0.18, 'sine', 0.2), 90);
    });
    game.events.on('finish', (e) => {
      [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.beep(f, 0.22, 'triangle', 0.2), i * 110));
      if (e.isNewBest) setTimeout(() => this.beep(1318, 0.5, 'triangle', 0.2), 480);
    });
    game.events.on('car', (e) => {
      if (e.type === 'land') this.thump(Math.min(1, e.impact / 25));
      else if (e.type === 'wallHit') this.noiseBurst(Math.min(1, e.impact / 30));
      else if (e.type === 'jump' || e.type === 'doubleJump') this.beep(220, 0.08, 'sine', 0.08);
      else if (e.type === 'flip') this.sweep(300, 900, 0.25);
      else if (e.type === 'turboPad') this.sweep(200, 1200, 0.4);
      else if (e.type === 'driftEnd' && e.miniTurbo) this.sweep(400, 1000, 0.25);
    });
  }

  /** Browsers only allow audio after a user gesture. */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.6;
    this.master.connect(ctx.destination);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = 'square';
    this.engineOsc.connect(this.engineFilter);
    this.engineOsc2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();

    const noise = this.noiseBuffer();
    this.noise = noise;
    const skidSrc = ctx.createBufferSource();
    skidSrc.buffer = noise;
    skidSrc.loop = true;
    const skidBand = ctx.createBiquadFilter();
    skidBand.type = 'bandpass';
    skidBand.frequency.value = 1500;
    skidBand.Q.value = 3;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    skidSrc.connect(skidBand).connect(this.skidGain).connect(this.master);
    skidSrc.start();

    const boostSrc = ctx.createBufferSource();
    boostSrc.buffer = noise;
    boostSrc.loop = true;
    const boostLow = ctx.createBiquadFilter();
    boostLow.type = 'lowpass';
    boostLow.frequency.value = 700;
    this.boostGain = ctx.createGain();
    this.boostGain.gain.value = 0;
    boostSrc.connect(boostLow).connect(this.boostGain).connect(this.master);
    boostSrc.start();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.value = m ? 0 : 0.6;
  }

  /** Smoothed values, written straight to AudioParam.value (see update()). */
  private sm = { freq: 60, filter: 800, engine: 0, skid: 0, boost: 0 };

  /**
   * Called every frame. We smooth in JS and assign `.value` directly instead of calling
   * setTargetAtTime() 60 times a second: on Safari/WebKit every automation call is kept
   * on the parameter's timeline, which grows until the page slows down and gets killed.
   */
  update(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const car = this.game.sim.car;
    const speed = speedOf(car);
    const inMenu = this.game.phase === 'menu';
    // Pseudo gearbox: rpm climbs within each gear, then drops at the shift.
    const gears = [0, 13, 24, 35, 47, 60, 90];
    let g = 0;
    while (g < gears.length - 2 && speed > gears[g + 1]) g++;
    const rpm = (speed - gears[g]) / (gears[g + 1] - gears[g]);
    const throttle = Math.max(0, this.game.lastCommand.throttle);
    const skid = car.grounded && (car.drifting || car.slip > 5) ? Math.min(1, car.slip / 14) : 0;
    const k = 0.25; // per-frame smoothing
    const sm = this.sm;
    sm.freq += (55 + rpm * 120 + g * 8 + (car.grounded ? 0 : 40 * throttle) - sm.freq) * k;
    sm.filter += (500 + throttle * 900 + speed * 10 - sm.filter) * k;
    sm.engine += ((inMenu ? 0.04 : 0.09 + throttle * 0.06) - sm.engine) * k;
    sm.skid += ((inMenu ? 0 : skid * 0.16) - sm.skid) * k;
    sm.boost += ((!inMenu && (car.boosting || car.turboTime > 0) ? 0.25 : 0) - sm.boost) * k;
    this.engineOsc.frequency.value = sm.freq;
    this.engineOsc2.frequency.value = sm.freq * 0.5;
    this.engineFilter.frequency.value = sm.filter;
    this.engineGain.gain.value = sm.engine;
    this.skidGain.gain.value = sm.skid;
    this.boostGain.gain.value = sm.boost;
  }

  private noiseBuffer(): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** Phones choke on hundreds of short-lived audio nodes: one shot per kind per interval. */
  private allow(kind: string, minGapMs: number): boolean {
    const now = performance.now();
    if (now - (this.lastShot.get(kind) ?? -1e9) < minGapMs) return false;
    this.lastShot.set(kind, now);
    return true;
  }

  private beep(freq: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.ctx || !this.allow(`beep${freq}`, 40)) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private sweep(from: number, to: number, dur: number): void {
    if (!this.ctx || !this.allow('sweep', 150)) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private thump(strength: number): void {
    if (!this.ctx || strength < 0.15 || !this.allow('thump', 120)) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    g.gain.setValueAtTime(0.35 * strength, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.3);
  }

  private noiseBurst(strength: number): void {
    if (!this.ctx || !this.allow('crash', 180)) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    if (!this.noise) return;
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.4 * strength, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.35);
  }
}
