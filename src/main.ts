import './fonts.css';
import './style.css';
import { FixedStepLoop } from './application/FixedStepLoop';
import { Game } from './application/Game';
import type { TrackSource } from './application/ports';
import { TrackWorld } from './domain/track/TrackWorld';
import { AudioEngine } from './infrastructure/audio/AudioEngine';
import { CompositeInput, GamepadInput, KeyboardInput } from './infrastructure/input/Inputs';
import { TouchInput } from './infrastructure/input/TouchInput';
import { SceneRenderer } from './infrastructure/render/SceneRenderer';
import { LocalRecordStore } from './infrastructure/storage/LocalRecordStore';
import { TRACKS } from './data/tracks';
import { Hud } from './infrastructure/ui/Hud';

interface Settings {
  quality: 'high' | 'low';
  muted: boolean;
}

const SETTINGS_KEY = 'neighborhood-drift.settings.v1';

function loadSettings(isTouch: boolean): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return JSON.parse(raw) as Settings;
  } catch {
    /* ignore */
  }
  return { quality: isTouch ? 'low' : 'high', muted: false };
}

function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

/**
 * Composition root: the only place that knows every concrete class.
 * Everything else depends on interfaces (TrackSource, InputSource, RecordStore).
 */
async function main(): Promise<void> {
  const app = document.getElementById('app')!;
  const canvas = document.createElement('canvas');
  canvas.className = 'view';
  app.appendChild(canvas);

  const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const settings = loadSettings(isTouch);

  // Pick the track from the URL hash (#track-id), default to the first one.
  // Every track comes through the same TrackSource port: procedural, OpenStreetMap, JSON...
  const entry = TRACKS.find((t) => `#${t.id}` === location.hash) ?? TRACKS[0];
  const source: TrackSource = entry.source;
  const world = new TrackWorld(await source.load());

  const touch = new TouchInput(app);
  touch.setVisible(isTouch);
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') touch.setVisible(true);
  });

  const input = new CompositeInput([new KeyboardInput(window), new GamepadInput(), touch]);
  const game = new Game(world, input, new LocalRecordStore());

  const renderer = new SceneRenderer(canvas, world, game, {
    shadows: settings.quality === 'high',
    pixelRatio: Math.min(window.devicePixelRatio || 1, settings.quality === 'high' ? 2 : 1),
  });
  const audio = new AudioEngine(game, settings.muted);

  const hud = new Hud(app, game, {
    play: () => {
      audio.unlock();
      tryFullscreenLandscape(isTouch);
      game.restart();
    },
    restart: () => {
      audio.unlock();
      game.restart();
    },
    menu: () => game.showMenu(),
    respawn: (down) => touch.pressRespawn(down),
    toggleSound: () => {
      settings.muted = !settings.muted;
      saveSettings(settings);
      audio.setMuted(settings.muted);
      return !settings.muted;
    },
    toggleQuality: () => {
      settings.quality = settings.quality === 'high' ? 'low' : 'high';
      saveSettings(settings);
      location.reload();
    },
    tracks: TRACKS.map((t) => ({ id: t.id, label: t.label, active: t === entry })),
    selectTrack: (id) => {
      location.hash = id;
      location.reload();
    },
    soundOn: !settings.muted,
    quality: settings.quality,
    touch: isTouch,
  });

  // Keyboard players can start from the menu with Enter / Space.
  window.addEventListener('keydown', (e) => {
    audio.unlock();
    if (game.phase === 'menu' && (e.code === 'Enter' || e.code === 'Space')) game.restart();
    if (game.phase === 'finished' && e.code === 'Escape') game.showMenu();
  });

  game.events.on('phase', (p) => {
    app.classList.toggle('in-race', p !== 'menu');
    touch.invalidateLayout();
  });
  app.classList.toggle('in-race', game.phase !== 'menu');

  const resize = () => renderer.resize(app.clientWidth, app.clientHeight);
  window.addEventListener('resize', resize);
  resize();

  game.events.onError = reportError;

  // If the phone's GPU drops the WebGL context (memory pressure, app switch), say so
  // and offer a reload instead of leaving a frozen or blank screen.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    showFatal('Το κινητό σταμάτησε τα γραφικά (WebGL). Πάτα για να ξαναφορτώσει.');
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  const loop = new FixedStepLoop(
    () => game.tick(),
    (alpha, dt) => {
      renderer.render(alpha, dt);
      hud.update(dt);
      audio.update();
    },
  );
  const frame = (t: number) => {
    // Schedule first: an error in one frame must never stop the game for good.
    requestAnimationFrame(frame);
    try {
      loop.frame(t);
    } catch (err) {
      reportError(err);
    }
  };
  requestAnimationFrame(frame);
  document.getElementById('boot')?.remove();
}

/** Small on-screen error line: lets a player send a screenshot of what went wrong. */
let lastError = '';
function reportError(err: unknown): void {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  console.error(err);
  if (msg === lastError) return;
  lastError = msg;
  let el = document.getElementById('err');
  if (!el) {
    el = document.createElement('div');
    el.id = 'err';
    document.body.appendChild(el);
  }
  el.textContent = `⚠ ${msg}`;
}

function showFatal(text: string): void {
  let el = document.getElementById('fatal');
  if (!el) {
    el = document.createElement('button');
    el.id = 'fatal';
    el.addEventListener('click', () => location.reload());
    document.body.appendChild(el);
  }
  el.textContent = text;
}

window.addEventListener('error', (e) => reportError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason));

function tryFullscreenLandscape(isTouch: boolean): void {
  if (!isTouch) return;
  const el = document.documentElement;
  el.requestFullscreen?.({ navigationUI: 'hide' })
    .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
    .catch(() => {
      /* not supported (e.g. iOS Safari, iframes) — that's fine */
    });
}

main().catch((err) => {
  console.error(err);
  const boot = document.getElementById('boot');
  if (boot) boot.textContent = `Σφάλμα: ${String(err)}`;
});
