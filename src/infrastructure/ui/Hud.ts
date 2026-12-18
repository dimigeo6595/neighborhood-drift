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
  selectTrack(id: string): void;
  tracks: { id: string; label: string; active: boolean }[];
  soundOn: boolean;
  quality: 'high' | 'low';
  touch: boolean;
}

const SLOGANS = [
  'ΤΟ ΣΤΕΝΟ ΣΟΥ ΕΙΝΑΙ ΠΙΣΤΑ',
  'DRIFT ΜΕΧΡΙ ΤΟ ΠΕΡΙΠΤΕΡΟ',
  'ΣΠΑΣΕ ΤΟ ΡΕΚΟΡ ΤΗΣ ΓΕΙΤΟΝΙΑΣ',
  'Ο GHOST ΣΟΥ ΣΕ ΠΕΡΙΜΕΝΕΙ',
  'ΧΩΡΙΣ ΠΑΡΚΑΡΙΣΜΑ ΣΤΗ ΔΙΠΛΗ ΣΕΙΡΑ',
  'BOOST · FLIP · REPEAT',
  'ΚΑΘΕ ΧΙΛΙΟΣΤΟ ΜΕΤΡΑΕΙ',
];

/**
 * DOM overlay: timer, speed, boost, splits, minimap, countdown, menu and results.
 * Subscribes to game events and reads state once per frame. Holds no game logic.
 */
export class Hud {
  private readonly el: HTMLElement;
  private readonly $ = <T extends HTMLElement = HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;
  private splitTimer = 0;
  private centerTimer = 0;
  private readonly minimap: Minimap;
  private lastSpeed = -1;
  private lastTime = '';
  private lastBoost = -1;
  private lastFlags = '';
  private lastDrift = -1;
  private mapTimer = 0;
  private timerMain!: HTMLElement;
  private timerMs!: HTMLElement;
  private speedEl!: HTMLElement;
  private boostFill!: HTMLElement;
  private boostEl!: HTMLElement;
  private driftEl!: HTMLElement;

  constructor(
    parent: HTMLElement,
    private readonly game: Game,
    actions: HudActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.innerHTML = template(actions);
    parent.appendChild(this.el);
    this.minimap = new Minimap(this.$<HTMLCanvasElement>('.minimap'), game);
    // Cache the elements touched every frame (no querySelector in the hot path).
    this.timerMain = this.$('.timer .t-main');
    this.timerMs = this.$('.timer small');
    this.speedEl = this.$('.speed b');
    this.boostFill = this.$('.boost-fill');
    this.boostEl = this.$('.boost');
    this.driftEl = this.$('.drift-live');

    this.$('.btn-play').addEventListener('click', () => actions.play());
    this.$('.btn-again').addEventListener('click', () => actions.restart());
    this.$('.btn-menu').addEventListener('click', () => actions.menu());
    this.$('.ib-restart').addEventListener('click', () => actions.restart());
    this.$('.ib-menu').addEventListener('click', () => actions.menu());
    const resp = this.$('.ib-respawn');
    resp.addEventListener('pointerdown', () => actions.respawn(true));
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) resp.addEventListener(ev, () => actions.respawn(false));
    const snd = this.$('.btn-sound');
    snd.addEventListener('click', () => (snd.textContent = actions.toggleSound() ? 'ΗΧΟΣ ON' : 'ΗΧΟΣ OFF'));
    this.$('.btn-quality').addEventListener('click', () => actions.toggleQuality());
    for (const b of this.el.querySelectorAll<HTMLElement>('.track-chip')) {
      b.addEventListener('click', () => actions.selectTrack(b.dataset.id!));
    }

    const data = game.world.data;
    this.$('.track-name').textContent = data.name;
    this.$('.track-sub').textContent = data.subtitle;
    const m = data.medals;
    this.$('.medal-table').innerHTML = (['author', 'gold', 'silver', 'bronze'] as const)
      .map((k) => `<div class="mt" data-m="${k}"><i class="medal m-${k}"></i><span>${MEDAL_LABEL[k]}</span><b>${formatTime(m[k])}</b></div>`)
      .join('');
    this.$('.dare b').textContent = formatTime(m.author);

    game.events.on('phase', (p) => this.onPhase(p));
    game.events.on('countdown', (n) => this.center(n === 0 ? 'GO!' : String(n), n === 0 ? 'go' : 'count', 0.75));
    game.events.on('checkpoint', (e) => {
      this.$('.cp b').textContent = `${e.index + 1}/${e.total}`;
      const split = this.$('.split');
      split.innerHTML = `<span class="split-time">${formatTime(e.timeMs)}</span>${
        e.diffMs !== undefined ? `<span class="split-diff ${e.diffMs <= 0 ? 'faster' : 'slower'}">${formatDiff(e.diffMs)}</span>` : ''
      }`;
      split.classList.remove('show');
      void split.offsetWidth; // restart the CSS animation
      split.classList.add('show');
      this.splitTimer = 2.4;
    });
    game.events.on('car', (e) => {
      if (e.type === 'driftEnd' && e.score > 150) {
        this.center(`DRIFT +${e.score}${e.miniTurbo ? ' · TURBO' : ''}`, 'drift', 1.1);
      } else if (e.type === 'flip') {
        this.center('FLIP!', 'trick', 0.7);
      } else if (e.type === 'land' && !e.clean) {
        this.center('ΑΟΥΤΣ', 'bad', 0.8);
      } else if (e.type === 'land' && e.impact > 14) {
        this.center('ΠΤΗΣΗ!', 'trick', 0.6);
      } else if (e.type === 'turboPad') {
        this.center('TURBO', 'turbo', 0.5);
      }
    });
    game.events.on('respawn', () => this.center('CHECKPOINT', 'trick', 0.5));
    game.events.on('finish', (e) => this.showResults(e.timeMs, e.medal, e.isNewBest, e.diffMs, e.bestMs));
    this.onPhase(game.phase);
  }

  private center(text: string, kind: string, seconds: number): void {
    const c = this.$('.center-msg');
    c.textContent = text;
    c.className = `center-msg ${kind}`;
    void c.offsetWidth;
    c.classList.add('show');
    this.centerTimer = seconds;
  }

  private onPhase(p: GamePhase): void {
    this.el.dataset.phase = p;
    this.$('.menu').classList.toggle('show', p === 'menu');
    this.$('.results').classList.remove('show');
    if (p === 'menu') this.refreshMenuBest();
    if (p === 'countdown') {
      this.$('.cp b').textContent = `0/${this.game.world.data.gates.length - 1}`;
      this.$('.split').classList.remove('show');
    }
  }

  private refreshMenuBest(): void {
    const best = this.game.best;
    const el = this.$('.menu-best');
    if (!best) {
      el.innerHTML = '<span class="nobest">Κανένας χρόνος ακόμα.<br>Γράψε ιστορία.</span>';
      return;
    }
    const medal = medalFor(best.timeMs, this.game.world.data.medals);
    el.innerHTML = `<span>ΤΟ ΡΕΚΟΡ ΣΟΥ</span><b>${formatTime(best.timeMs)}</b><i class="medal m-${medal}"></i>`;
    this.el.querySelectorAll<HTMLElement>('.mt').forEach((r) =>
      r.classList.toggle('got', best.timeMs <= this.game.world.data.medals[r.dataset.m as 'gold']),
    );
  }

  private showResults(timeMs: number, medal: MedalName, isNewBest: boolean, diffMs?: number, bestMs?: number): void {
    const r = this.$('.results');
    const medals = this.game.world.data.medals;
    this.$('.res-time').textContent = formatTime(timeMs);
    const rm = this.$('.res-medal');
    rm.className = `res-medal m-${medal}`;
    rm.innerHTML = medal === 'none' ? '<span>ΧΩΡΙΣ<br>ΜΕΤΑΛΛΙΟ</span>' : `<span>${MEDAL_LABEL[medal].toUpperCase()}</span>`;
    this.$('.res-best').innerHTML = isNewBest
      ? `<span class="stamp">ΝΕΟ ΡΕΚΟΡ!</span>${diffMs !== undefined ? ` <span class="faster">${formatDiff(diffMs)}</span>` : ''}`
      : `ΡΕΚΟΡ ${formatTime(bestMs ?? 0)} <span class="slower">${formatDiff(diffMs ?? 0)}</span>`;
    const next = (['author', 'gold', 'silver', 'bronze'] as const).filter((k) => timeMs > medals[k]).shift();
    this.$('.res-next').textContent = next
      ? `Επόμενο: ${MEDAL_LABEL[next]} στο ${formatTime(medals[next])}`
      : 'Πήρες τα πάντα. Θρύλος της γειτονιάς.';
    r.classList.toggle('party', isNewBest);
    setTimeout(() => r.classList.add('show'), 900);
  }

  /**
   * Per-frame HUD refresh. Only touches the DOM when a value actually changed:
   * every DOM write costs style/layout work, which phones feel.
   */
  update(dt: number): void {
    const g = this.game;
    const car = g.sim.car;
    const t = formatTime(g.raceTimeMs);
    if (t !== this.lastTime) {
      const main = t.slice(0, -4);
      if (main !== this.lastTime.slice(0, -4)) this.timerMain.textContent = main;
      this.timerMs.textContent = t.slice(-4);
      this.lastTime = t;
    }
    const kmh = Math.round(speedOf(car) * 3.6);
    if (kmh !== this.lastSpeed) {
      this.lastSpeed = kmh;
      this.speedEl.textContent = String(kmh);
    }
    const boost = Math.round(car.boost);
    if (boost !== this.lastBoost) {
      this.lastBoost = boost;
      this.boostFill.style.transform = `scaleX(${boost / 100})`;
    }
    const flags = `${car.boosting ? 'b' : ''}${car.turboTime > 0 ? 't' : ''}`;
    if (flags !== this.lastFlags) {
      this.lastFlags = flags;
      this.boostEl.classList.toggle('active', car.boosting);
      this.boostEl.classList.toggle('turbo', car.turboTime > 0);
    }
    const drift = car.drifting ? Math.round(car.driftScore / 10) * 10 : -1;
    if (drift !== this.lastDrift) {
      if (drift < 0) this.driftEl.classList.remove('show');
      else {
        if (this.lastDrift < 0) this.driftEl.classList.add('show');
        this.driftEl.textContent = `DRIFT ${drift}`;
      }
      this.lastDrift = drift;
    }

    if (this.splitTimer > 0 && (this.splitTimer -= dt) <= 0) this.$('.split').classList.remove('show');
    if (this.centerTimer > 0 && (this.centerTimer -= dt) <= 0) this.$('.center-msg').classList.remove('show');
    // The minimap doesn't need 60+ fps.
    if ((this.mapTimer -= dt) <= 0) {
      this.mapTimer = 1 / 20;
      this.minimap.draw();
    }
  }
}

/** North-up minimap: static layer drawn once, car/ghost/gates drawn per frame. */
class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly base: HTMLCanvasElement;
  private readonly scale: number;
  private readonly size = 150;
  private readonly cx: number;
  private readonly cz: number;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly game: Game,
  ) {
    const size = this.size;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = size * dpr;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    const d = game.world.data;
    // Fit the route (not the whole map) so the useful part is big.
    const xs = d.route.map((p) => p.x);
    const zs = d.route.map((p) => p.z);
    this.cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    this.scale = (size - 30) / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 100);

    this.base = document.createElement('canvas');
    this.base.width = this.base.height = size * dpr;
    const c = this.base.getContext('2d')!;
    c.scale(dpr, dpr);
    c.save();
    c.beginPath();
    c.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    c.fillStyle = 'rgba(12,11,16,0.72)';
    c.fill();
    c.clip();
    c.strokeStyle = 'rgba(255,255,255,0.14)';
    c.lineCap = 'round';
    for (const r of d.roads) {
      c.lineWidth = Math.max(1.5, r.width * this.scale);
      c.beginPath();
      r.points.forEach((p, i) => (i ? c.lineTo(...this.map(p.x, p.z)) : c.moveTo(...this.map(p.x, p.z))));
      c.stroke();
    }
    c.strokeStyle = '#d4ff00';
    c.lineWidth = 3;
    c.lineJoin = 'round';
    c.beginPath();
    d.route.forEach((p, i) => (i ? c.lineTo(...this.map(p.x, p.z)) : c.moveTo(...this.map(p.x, p.z))));
    c.stroke();
    c.restore();
    c.strokeStyle = '#d4ff00';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    c.stroke();
  }

  /** World → minimap. x = east (right), z = south (down): north-up, never mirrored. */
  private map(x: number, z: number): [number, number] {
    return [this.size / 2 + (x - this.cx) * this.scale, this.size / 2 + (z - this.cz) * this.scale];
  }

  draw(): void {
    const c = this.ctx;
    const size = this.size;
    c.clearRect(0, 0, size, size);
    c.drawImage(this.base, 0, 0, size, size);
    const g = this.game;
    const gates = g.world.data.gates;
    gates.forEach((gate, i) => {
      if (i < g.sim.nextGate) return;
      const [x, y] = this.map((gate.a.x + gate.b.x) / 2, (gate.a.z + gate.b.z) / 2);
      c.fillStyle = i === gates.length - 1 ? '#fff' : i === g.sim.nextGate ? '#20e0ff' : 'rgba(32,224,255,0.45)';
      c.beginPath();
      c.arc(x, y, i === g.sim.nextGate ? 4.5 : 2.5, 0, Math.PI * 2);
      c.fill();
    });
    if (g.ghost && g.phase !== 'menu') {
      const [x, y] = this.map(g.ghost.car.pos.x, g.ghost.car.pos.z);
      c.fillStyle = 'rgba(220,240,255,0.85)';
      c.beginPath();
      c.arc(x, y, 3, 0, Math.PI * 2);
      c.fill();
    }
    const car = g.sim.car;
    const [x, y] = this.map(car.pos.x, car.pos.z);
    c.save();
    c.translate(x, y);
    // Forward is (sin yaw, cos yaw) in screen space too; the arrow is drawn pointing up.
    c.rotate(Math.PI - car.yaw);
    c.fillStyle = '#ff4b1f';
    c.strokeStyle = '#fff';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(0, -7);
    c.lineTo(5, 6);
    c.lineTo(-5, 6);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }
}

function template(a: HudActions): string {
  const ticker = [...SLOGANS, ...SLOGANS].map((s) => `<span>${s}</span><i>✦</i>`).join('');
  const tracks =
    a.tracks.length > 1
      ? `<div class="tracks">${a.tracks
          .map((t) => `<button class="track-chip${t.active ? ' on' : ''}" data-id="${t.id}">${t.label}</button>`)
          .join('')}</div>`
      : '';
  const help = a.touch
    ? `<span><b>◀ ▶</b> τιμόνι</span><span><b>ΓΚΑΖΙ</b> · <b>ΦΡΕΝΟ</b></span><span><b>DRIFT BOOST JUMP</b> κρατάνε γκάζι</span><span><b>JUMP ×2</b> + τιμόνι = flip</span>`
    : `<span><b>W S</b> γκάζι · φρένο</span><span><b>A D</b> τιμόνι</span><span><b>SHIFT</b> drift</span><span><b>B</b> boost</span><span><b>SPACE</b> άλμα · ×2 flip</span><span><b>ENTER</b> checkpoint</span><span><b>R</b> restart</span>`;
  return `
  <div class="hud-top">
    <div class="cp">CP <b>0/5</b></div>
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
    <div class="timer"><span class="t-main">0:00</span><small>.000</small></div>
    <div class="dash">
      <div class="speed"><b>0</b><span>KM/H</span></div>
      <div class="boost"><div class="boost-fill"></div><span>BOOST</span></div>
    </div>
  </div>

  <div class="overlay menu">
    <div class="tape tape-top"><div class="tape-run">${ticker}</div></div>
    <div class="menu-body">
      <div class="sticker s1">NEW · 100% ΑΘΗΝΑ</div>
      <h1 class="logo"><span class="l1">ΓΕΙΤΟΝΙΑ</span><span class="l2">DRIFT</span></h1>
      <p class="tagline">Το στενό σου. Η πίστα σου. <em>Το ρεκόρ σου.</em></p>
      <div class="track-line"><span class="track-name"></span><span class="track-sub"></span></div>
      ${tracks}
      <div class="cta">
        <button class="btn-play">ΠΑΙΞΕ <span>▶</span></button>
        <div class="menu-best"></div>
      </div>
      <div class="medal-table"></div>
      <div class="help">${help}</div>
      <div class="settings">
        <button class="chip btn-sound">${a.soundOn ? 'ΗΧΟΣ ON' : 'ΗΧΟΣ OFF'}</button>
        <button class="chip btn-quality">ΓΡΑΦΙΚΑ ${a.quality === 'high' ? 'MAX' : 'LITE'}</button>
      </div>
    </div>
    <div class="dare"><span>AUTHOR TIME</span><b>0:00.000</b><span>ΜΠΟΡΕΙΣ;</span></div>
    <div class="tape tape-bottom"><div class="tape-run rev">${ticker}</div></div>
  </div>

  <div class="overlay results">
    <div class="res-card">
      <div class="res-label">ΤΕΡΜΑΤΙΣΜΟΣ</div>
      <div class="res-time"></div>
      <div class="res-best"></div>
      <div class="res-next"></div>
      <div class="row">
        <button class="btn-again">ΞΑΝΑ <span>↺</span></button>
        <button class="btn-menu">ΜΕΝΟΥ</button>
      </div>
    </div>
    <div class="res-medal"></div>
    <div class="confetti">${Array.from({ length: 28 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
  </div>
`;
}
