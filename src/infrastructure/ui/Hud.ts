import type { Game, GamePhase } from '../../application/Game';
import { speedOf } from '../../domain/car/CarState';
import { medalFor, type MedalName } from '../../domain/track/TrackData';
import { formatDiff, formatTime, MEDAL_LABEL } from './format';

export interface HudActions {
  play(): void;
  restart(): void;
  menu(): void;
  respawn(down: boolean): void;
  toggleSound(): boolean;
  toggleQuality(): void;
  soundOn: boolean;
  quality: 'high' | 'low';
  touch: boolean;
}

/**
 * DOM overlay: timer, speed, boost, splits, minimap, countdown, menu and results.
 * Subscribes to game events; reads state once per frame. Holds no game logic.
 */
export class Hud {
  private readonly el: HTMLElement;
  private readonly $ = <T extends HTMLElement = HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;
  private splitTimer = 0;
  private centerTimer = 0;
  private readonly minimap: Minimap;

  constructor(
    parent: HTMLElement,
    private readonly game: Game,
    actions: HudActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.innerHTML = TEMPLATE;
    parent.appendChild(this.el);
    this.minimap = new Minimap(this.$<HTMLCanvasElement>('.minimap'), game);

    this.$('.btn-play').addEventListener('click', () => actions.play());
    this.$('.btn-again').addEventListener('click', () => actions.restart());
    this.$('.btn-menu').addEventListener('click', () => actions.menu());
    this.$('.ib-restart').addEventListener('click', () => actions.restart());
    this.$('.ib-menu').addEventListener('click', () => actions.menu());
    const resp = this.$('.ib-respawn');
    resp.addEventListener('pointerdown', () => actions.respawn(true));
    resp.addEventListener('pointerup', () => actions.respawn(false));
    resp.addEventListener('pointerleave', () => actions.respawn(false));
    const snd = this.$('.btn-sound');
    snd.textContent = actions.soundOn ? 'Ήχος: ON' : 'Ήχος: OFF';
    snd.addEventListener('click', () => (snd.textContent = actions.toggleSound() ? 'Ήχος: ON' : 'Ήχος: OFF'));
    const q = this.$('.btn-quality');
    q.textContent = actions.quality === 'high' ? 'Γραφικά: Υψηλά' : 'Γραφικά: Χαμηλά';
    q.addEventListener('click', () => actions.toggleQuality());
    this.$('.help-keys').style.display = actions.touch ? 'none' : '';
    this.$('.help-touch').style.display = actions.touch ? '' : 'none';

    const data = game.world.data;
    this.$('.track-name').textContent = data.name;
    this.$('.track-sub').textContent = data.subtitle;
    const m = data.medals;
    this.$('.medal-table').innerHTML = (['author', 'gold', 'silver', 'bronze'] as const)
      .map((k) => `<div class="mt-row" data-m="${k}"><span class="medal m-${k}"></span>${MEDAL_LABEL[k]}<b>${formatTime(m[k])}</b></div>`)
      .join('');

    game.events.on('phase', (p) => this.onPhase(p));
    game.events.on('countdown', (n) => this.center(n === 0 ? 'GO!' : String(n), n === 0 ? 'go' : 'count', 0.7));
    game.events.on('checkpoint', (e) => {
      this.$('.cp').textContent = `CP ${e.index + 1}/${e.total}`;
      const split = this.$('.split');
      split.innerHTML = `<span class="split-time">${formatTime(e.timeMs)}</span>${
        e.diffMs !== undefined ? `<span class="split-diff ${e.diffMs <= 0 ? 'faster' : 'slower'}">${formatDiff(e.diffMs)}</span>` : ''
      }`;
      split.classList.add('show');
      this.splitTimer = 2.2;
    });
    game.events.on('car', (e) => {
      if (e.type === 'driftEnd' && e.score > 150) {
        this.center(`DRIFT ${e.score}${e.miniTurbo ? ' · TURBO' : ''}`, 'drift', 1.1);
      } else if (e.type === 'flip') {
        this.center('FLIP', 'trick', 0.6);
      } else if (e.type === 'land' && !e.clean) {
        this.center('ΚΑΚΗ ΠΡΟΣΓΕΙΩΣΗ', 'bad', 0.9);
      }
    });
    game.events.on('respawn', () => this.center('CHECKPOINT', 'trick', 0.5));
    game.events.on('finish', (e) => this.showResults(e.timeMs, e.medal, e.isNewBest, e.diffMs, e.bestMs));
    this.onPhase(game.phase);
  }

  private center(text: string, kind: string, seconds: number): void {
    const c = this.$('.center-msg');
    c.textContent = text;
    c.className = `center-msg show ${kind}`;
    this.centerTimer = seconds;
  }

  private onPhase(p: GamePhase): void {
    this.el.dataset.phase = p;
    this.$('.menu').classList.toggle('show', p === 'menu');
    this.$('.results').classList.toggle('show', false);
    if (p === 'menu') this.refreshMenuBest();
    if (p === 'countdown') {
      this.$('.cp').textContent = `CP 0/${this.game.world.data.gates.length - 1}`;
      this.$('.split').classList.remove('show');
    }
  }

  private refreshMenuBest(): void {
    const best = this.game.best;
    const el = this.$('.menu-best');
    if (!best) {
      el.innerHTML = 'Δεν έχεις χρόνο ακόμα';
      return;
    }
    const medal = medalFor(best.timeMs, this.game.world.data.medals);
    el.innerHTML = `Ρεκόρ <b>${formatTime(best.timeMs)}</b> <span class="medal m-${medal}"></span>`;
    this.el.querySelectorAll<HTMLElement>('.mt-row').forEach((r) => r.classList.toggle('got', best.timeMs <= this.game.world.data.medals[r.dataset.m as 'gold']));
  }

  private showResults(timeMs: number, medal: MedalName, isNewBest: boolean, diffMs?: number, bestMs?: number): void {
    const r = this.$('.results');
    this.$('.res-time').textContent = formatTime(timeMs);
    this.$('.res-medal').innerHTML = medal === 'none' ? 'Χωρίς μετάλλιο' : `<span class="medal big m-${medal}"></span>${MEDAL_LABEL[medal]}`;
    this.$('.res-best').innerHTML = isNewBest
      ? `<span class="newbest">ΝΕΟ ΡΕΚΟΡ${diffMs !== undefined ? ` <span class="faster">${formatDiff(diffMs)}</span>` : ''}</span>`
      : `Ρεκόρ ${formatTime(bestMs ?? 0)} <span class="slower">${formatDiff(diffMs ?? 0)}</span>`;
    setTimeout(() => r.classList.add('show'), 900);
  }

  update(dt: number): void {
    const g = this.game;
    const car = g.sim.car;
    this.$('.timer').textContent = formatTime(g.raceTimeMs);
    this.$('.speed b').textContent = String(Math.round(speedOf(car) * 3.6));
    this.$<HTMLElement>('.boost-fill').style.width = `${car.boost}%`;
    this.$('.boost').classList.toggle('active', car.boosting);
    this.$('.boost').classList.toggle('turbo', car.turboTime > 0);
    if (car.drifting) {
      this.$('.drift-live').textContent = `DRIFT ${Math.round(car.driftScore)}`;
      this.$('.drift-live').classList.add('show');
    } else this.$('.drift-live').classList.remove('show');

    if (this.splitTimer > 0 && (this.splitTimer -= dt) <= 0) this.$('.split').classList.remove('show');
    if (this.centerTimer > 0 && (this.centerTimer -= dt) <= 0) this.$('.center-msg').classList.remove('show');
    this.minimap.draw();
  }
}

/** North-up minimap: static layer drawn once, car/ghost dots drawn per frame. */
class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly base: HTMLCanvasElement;
  private readonly scale: number;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly game: Game,
  ) {
    const size = 150;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = size * dpr;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    const b = game.world.data.bounds;
    this.scale = (size - 16) / Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    this.base = document.createElement('canvas');
    this.base.width = this.base.height = size * dpr;
    const c = this.base.getContext('2d')!;
    c.scale(dpr, dpr);
    const d = game.world.data;
    c.fillStyle = 'rgba(10,14,22,0.55)';
    c.beginPath();
    c.roundRect(0, 0, size, size, 12);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    for (const r of d.roads) {
      c.lineWidth = Math.max(1.5, r.width * this.scale);
      c.beginPath();
      r.points.forEach((p, i) => (i ? c.lineTo(...this.map(p.x, p.z)) : c.moveTo(...this.map(p.x, p.z))));
      c.stroke();
    }
    c.strokeStyle = 'rgba(255,140,40,0.9)';
    c.lineWidth = 2.5;
    c.beginPath();
    d.route.forEach((p, i) => (i ? c.lineTo(...this.map(p.x, p.z)) : c.moveTo(...this.map(p.x, p.z))));
    c.stroke();
  }

  /** World → minimap. World +X points left on screen when looking down +Z, so mirror X. */
  private map(x: number, z: number): [number, number] {
    const b = this.game.world.data.bounds;
    return [8 + (b.maxX - x) * this.scale, 8 + (b.maxZ - z) * this.scale];
  }

  draw(): void {
    const c = this.ctx;
    const size = 150;
    c.clearRect(0, 0, size, size);
    c.drawImage(this.base, 0, 0, size, size);
    const g = this.game;
    const gates = g.world.data.gates;
    gates.forEach((gate, i) => {
      if (i < g.sim.nextGate) return;
      const [x, y] = this.map((gate.a.x + gate.b.x) / 2, (gate.a.z + gate.b.z) / 2);
      c.fillStyle = i === gates.length - 1 ? '#fff' : i === g.sim.nextGate ? '#29d3ff' : 'rgba(41,211,255,0.45)';
      c.beginPath();
      c.arc(x, y, i === g.sim.nextGate ? 4 : 2.5, 0, Math.PI * 2);
      c.fill();
    });
    if (g.ghost && g.phase !== 'menu') {
      const [x, y] = this.map(g.ghost.car.pos.x, g.ghost.car.pos.z);
      c.fillStyle = 'rgba(200,235,255,0.8)';
      c.beginPath();
      c.arc(x, y, 3, 0, Math.PI * 2);
      c.fill();
    }
    const car = g.sim.car;
    const [x, y] = this.map(car.pos.x, car.pos.z);
    c.save();
    c.translate(x, y);
    c.rotate(-car.yaw);
    c.fillStyle = '#ff5a1f';
    c.strokeStyle = '#fff';
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(0, -6);
    c.lineTo(4.5, 5);
    c.lineTo(-4.5, 5);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }
}

const TEMPLATE = `
  <div class="hud-top">
    <div class="cp">CP 0/5</div>
    <div class="split"></div>
    <div class="top-right">
      <canvas class="minimap"></canvas>
      <div class="icon-btns">
        <button class="ib ib-respawn" title="Checkpoint (Enter)">⟲ CP</button>
        <button class="ib ib-restart" title="Restart (R)">↺</button>
        <button class="ib ib-menu" title="Μενού">☰</button>
      </div>
    </div>
  </div>
  <div class="center-msg"></div>
  <div class="drift-live"></div>
  <div class="hud-bottom">
    <div class="timer">0:00.000</div>
    <div class="speed"><b>0</b> km/h</div>
    <div class="boost"><div class="boost-fill"></div><span>BOOST</span></div>
  </div>

  <div class="overlay menu">
    <div class="panel">
      <div class="logo">ΓΕΙΤΟΝΙΑ <span>DRIFT</span></div>
      <div class="track-name"></div>
      <div class="track-sub"></div>
      <div class="menu-best"></div>
      <button class="btn btn-play">ΠΑΙΞΕ</button>
      <div class="medal-table"></div>
      <div class="help help-keys">
        <b>W/↑</b> γκάζι · <b>S/↓</b> φρένο · <b>A D</b> τιμόνι · <b>Shift</b> drift · <b>Space</b> άλμα (×2 + κατεύθυνση = flip) · <b>B</b> boost · <b>I K</b> pitch στον αέρα · <b>Enter</b> checkpoint · <b>R</b> restart
      </div>
      <div class="help help-touch">
        Αριστερά: τιμόνι (σύρε) · Δεξιά: άλμα, boost, drift, φρένο · Το γκάζι είναι αυτόματο · Γύρνα το κινητό οριζόντια
      </div>
      <div class="settings">
        <button class="btn small btn-sound"></button>
        <button class="btn small btn-quality"></button>
      </div>
    </div>
  </div>

  <div class="overlay results">
    <div class="panel">
      <div class="res-label">ΤΕΡΜΑΤΙΣΜΟΣ</div>
      <div class="res-time"></div>
      <div class="res-medal"></div>
      <div class="res-best"></div>
      <div class="row">
        <button class="btn btn-again">ΞΑΝΑ</button>
        <button class="btn ghost btn-menu">ΜΕΝΟΥ</button>
      </div>
    </div>
  </div>
`;
