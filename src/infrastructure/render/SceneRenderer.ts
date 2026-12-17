import * as THREE from 'three';
import type { Game } from '../../application/Game';
import type { CarEvent } from '../../domain/car/CarState';
import type { TrackWorld } from '../../domain/track/TrackWorld';
import { CameraRig } from './CameraRig';
import { CarModel } from './CarModel';
import { CarEffects } from './Effects';
import { buildWorld, type WorldVisuals } from './WorldBuilder';

export interface RenderOptions {
  shadows: boolean;
  pixelRatio: number;
}

/**
 * Presentation adapter: reads game state and draws it. Owns everything Three.js.
 * It never changes game state; swapping it for another renderer would not touch the domain.
 */
export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly rig: CameraRig;
  private readonly sun: THREE.DirectionalLight;
  private readonly player: CarModel;
  private readonly ghost: CarModel;
  private readonly effects: CarEffects;
  private readonly visuals: WorldVisuals;
  private time = 0;

  constructor(
    canvas: HTMLCanvasElement,
    world: TrackWorld,
    private readonly game: Game,
    opts: RenderOptions,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: opts.pixelRatio <= 1.5, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(opts.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = opts.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    // Late-afternoon Athens light: warm sun, hazy blue sky.
    const skyColor = new THREE.Color(0xa9d2f0);
    this.scene.background = skyColor;
    this.scene.fog = new THREE.Fog(0xcfe0ea, 180, 1500);
    this.scene.add(buildSky());
    this.scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x9b8a70, 1.25));
    this.sun = new THREE.DirectionalLight(0xffe9c4, 2.6);
    this.sun.castShadow = opts.shadows;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -55;
    sc.right = sc.top = 55;
    sc.near = 1;
    sc.far = 260;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);

    this.visuals = buildWorld(world.data, world, opts.shadows);
    this.scene.add(this.visuals.root);

    this.player = new CarModel(0xff5a1f, false, opts.shadows);
    this.ghost = new CarModel(0xffffff, true, false);
    this.scene.add(this.player.root, this.ghost.root);

    this.effects = new CarEffects(world);
    this.scene.add(this.effects.particles.points, this.effects.skids.mesh);

    this.rig = new CameraRig(1, (x, z) => world.groundHeight(x, z, false));

    game.events.on('car', (e) => this.onCarEvent(e));
    game.events.on('phase', (p) => {
      this.rig.orbit = p === 'menu';
      if (p === 'countdown') {
        this.rig.snap();
        this.effects.skids.clear();
      }
    });
    game.events.on('respawn', () => this.rig.snap());
    this.rig.orbit = game.phase === 'menu';
  }

  private onCarEvent(e: CarEvent): void {
    const c = this.game.sim.car;
    if (e.type === 'land') {
      this.rig.addShake(Math.min(0.8, e.impact / 30));
      if (e.impact > 8) this.effects.burst(c.pos.x, c.pos.y, c.pos.z, e.clean ? 14 : 30);
    } else if (e.type === 'wallHit') {
      this.rig.addShake(Math.min(1, e.impact / 25));
      this.effects.burst(c.pos.x, c.pos.y, c.pos.z, 12, 1, 0.75, 0.3);
    } else if (e.type === 'turboPad' || (e.type === 'driftEnd' && e.miniTurbo)) {
      this.rig.addShake(0.25);
    }
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / h;
    // Portrait phones: widen the view a bit so you can see the road.
    this.rig.camera.updateProjectionMatrix();
    this.effects.particles.setViewportHeight(h * this.renderer.getPixelRatio());
  }

  render(alpha: number, dt: number): void {
    this.time += dt;
    const game = this.game;
    const pose = game.playerPose(alpha);
    const car = game.sim.car;

    const braking = game.phase !== 'menu' && game.lastCommand.throttle < 0;
    this.player.update(pose, car, braking, this.time);
    this.player.root.updateMatrixWorld();

    const gp = game.ghostPose(alpha);
    this.ghost.root.visible = !!gp && game.phase !== 'menu';
    if (gp && game.ghost) this.ghost.update(gp, game.ghost.car, false, this.time);

    this.effects.update(car, this.player.root, dt);
    this.rig.update(pose, car, dt);

    // Shadow camera follows the car.
    this.sun.position.set(pose.x - 70, pose.y + 110, pose.z - 50);
    this.sun.target.position.set(pose.x, pose.y, pose.z);

    // Highlight the next gate.
    const next = game.sim.nextGate;
    this.visuals.gates.forEach((g, i) => {
      if (i === this.visuals.gates.length - 1) return;
      const pulse = 1.2 + Math.sin(this.time * 6) * 0.6;
      g.material.emissiveIntensity = i === next ? pulse + 0.8 : i < next ? 0.15 : 0.6;
    });
    this.visuals.padTexture.offset.y = (this.time * 1.6) % 1;

    this.renderer.render(this.scene, this.rig.camera);
  }
}

/** Big inverted sphere with a vertical gradient: hazy horizon, deeper blue above. */
function buildSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(2400, 24, 12);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; }`,
    fragmentShader: `varying vec3 vDir; void main(){
      float h = clamp(vDir.y, 0.0, 1.0);
      vec3 horizon = vec3(0.86, 0.90, 0.92);
      vec3 zenith = vec3(0.30, 0.56, 0.86);
      gl_FragColor = vec4(mix(horizon, zenith, pow(h, 0.55)), 1.0);
    }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.onBeforeRender = (_r, _s, cam) => m.position.copy(cam.position);
  return m;
}
