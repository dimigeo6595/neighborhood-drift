import * as THREE from 'three';
import type { CarState } from '../../domain/car/CarState';
import type { TrackWorld } from '../../domain/track/TrackWorld';

/**
 * Pooled particle system (one draw call). Particles are reused from a fixed pool:
 * nothing is allocated per frame, so there are no garbage-collection hiccups.
 */
export class Particles {
  readonly points: THREE.Points;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly size: Float32Array;
  private readonly startSize: Float32Array;
  private readonly color: Float32Array;
  private readonly alpha: Float32Array;
  private next = 0;

  constructor(max = 600) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size = new Float32Array(max);
    this.startSize = new Float32Array(max);
    this.color = new Float32Array(max * 3);
    this.alpha = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uScale: { value: 400 }, uMax: { value: 96 } },
      vertexShader: `
        attribute float aSize; attribute vec3 aColor; attribute float aAlpha;
        varying vec3 vColor; varying float vAlpha;
        uniform float uScale; uniform float uMax;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float depth = -mv.z;
          vColor = aColor;
          // Particles right in front of the lens would cover the whole screen (huge overdraw
          // on phone GPUs): fade them out and cap the sprite size.
          vAlpha = aAlpha * smoothstep(1.2, 3.0, depth);
          gl_PointSize = min(aSize * uScale / max(depth, 0.5), uMax);
          gl_Position = vAlpha > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.15, d));
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  setViewportHeight(h: number): void {
    const u = (this.points.material as THREE.ShaderMaterial).uniforms;
    u.uScale.value = h * 0.32;
    u.uMax.value = Math.max(24, h * 0.12);
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, r: number, g: number, b: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.color.set([r, g, b], i * 3);
    this.life[i] = life;
    this.maxLife[i] = life;
    this.startSize[i] = size;
  }

  private alive = false;

  update(dt: number): void {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      any = true;
      this.life[i] -= dt;
      const t = 1 - this.life[i] / this.maxLife[i];
      const k = i * 3;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      this.vel[k] *= 1 - 1.5 * dt;
      this.vel[k + 2] *= 1 - 1.5 * dt;
      this.size[i] = this.startSize[i] * (1 + t * 2.2);
      this.alpha[i] = Math.max(0, (1 - t) * 0.55);
    }
    // Nothing alive now and nothing last frame either: no need to upload anything.
    if (!any && !this.alive) return;
    this.alive = any;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
  }
}

/** Tire marks as a ring buffer of quads in a single dynamic mesh. */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly max = 1400;
  private readonly pos: Float32Array;
  private next = 0;
  private last: (THREE.Vector3 | null)[] = [null, null];

  constructor() {
    this.pos = new Float32Array(this.max * 6 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }),
    );
    this.mesh.frustumCulled = false;
  }

  /** wheel: 0 = rear left, 1 = rear right */
  add(wheel: number, p: THREE.Vector3 | null): void {
    const prev = this.last[wheel];
    this.last[wheel] = p ? p.clone() : null;
    if (!p || !prev || prev.distanceToSquared(p) < 0.04 || prev.distanceToSquared(p) > 9) return;
    const dx = p.x - prev.x;
    const dz = p.z - prev.z;
    const len = Math.hypot(dx, dz);
    const nx = (-dz / len) * 0.16;
    const nz = (dx / len) * 0.16;
    const quad = [
      prev.x + nx, prev.y, prev.z + nz,
      prev.x - nx, prev.y, prev.z - nz,
      p.x - nx, p.y, p.z - nz,
      prev.x + nx, prev.y, prev.z + nz,
      p.x - nx, p.y, p.z - nz,
      p.x + nx, p.y, p.z + nz,
    ];
    this.pos.set(quad, this.next * 18);
    // Upload only the quad that changed, not the whole 100 KB buffer.
    const attr = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    attr.clearUpdateRanges();
    attr.addUpdateRange(this.next * 18, 18);
    attr.needsUpdate = true;
    this.next = (this.next + 1) % this.max;
  }

  clear(): void {
    this.pos.fill(0);
    this.last = [null, null];
    const attr = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    attr.clearUpdateRanges();
    attr.needsUpdate = true;
  }
}

/** Spawns smoke, sparks and tire marks from the car's state. */
export class CarEffects {
  readonly particles = new Particles(700);
  readonly skids = new SkidMarks();
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly world: TrackWorld) {}

  update(car: CarState, root: THREE.Object3D, dt: number): void {
    const skidding = car.grounded && (car.drifting || car.slip > 5);
    for (let w = 0; w < 2; w++) {
      const x = w === 0 ? 0.92 : -0.92;
      this.tmp.set(x, 0, -1.35).applyMatrix4(root.matrixWorld);
      if (skidding) {
        this.tmp.y = this.world.groundHeight(this.tmp.x, this.tmp.z, false) + 0.07;
        this.skids.add(w, this.tmp);
        if (Math.random() < 0.7) {
          this.particles.emit(this.tmp.x, this.tmp.y + 0.3, this.tmp.z, (Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2, 1.1, 0.9, 0.92, 0.92, 0.92);
        }
      } else {
        this.skids.add(w, null);
      }
    }
    if (car.boosting || car.turboTime > 0) {
      for (const x of [-0.42, 0.42]) {
        this.tmp.set(x, 0.45, -2.4).applyMatrix4(root.matrixWorld);
        const hot = car.boosting;
        this.particles.emit(this.tmp.x, this.tmp.y, this.tmp.z, (Math.random() - 0.5), Math.random() * 0.5, (Math.random() - 0.5), hot ? 0.35 : 0.25, hot ? 0.3 : 0.22, 1, hot ? 0.55 : 0.85, hot ? 0.1 : 0.3);
      }
    }
    this.particles.update(dt);
  }

  burst(x: number, y: number, z: number, count: number, r = 0.85, g = 0.8, b = 0.7): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 3 + Math.random() * 5;
      this.particles.emit(x, y + 0.3, z, Math.cos(a) * s, 1 + Math.random() * 2, Math.sin(a) * s, 0.9, 1.1, r, g, b);
    }
  }
}
