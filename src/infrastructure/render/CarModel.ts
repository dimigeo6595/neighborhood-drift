import * as THREE from 'three';
import type { CarState } from '../../domain/car/CarState';
import type { Pose } from '../../application/Game';

/**
 * Low-poly stylized car built from primitives.
 * Hierarchy: root (position + yaw) → tilt (pitch, roll, flips) → body parts and wheels.
 */
export class CarModel {
  readonly root = new THREE.Group();
  private readonly tilt = new THREE.Group();
  private readonly wheels: THREE.Group[] = [];
  private readonly frontPivots: THREE.Group[] = [];
  private readonly flames: THREE.Mesh[] = [];
  private readonly tailMat: THREE.MeshStandardMaterial;

  constructor(color: number, ghost = false, shadows = true) {
    this.root.add(this.tilt);
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.32, depthWrite: false });
    const mat = (c: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
      ghost ? ghostMat : new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.2, ...extra });

    // Body: side profile extruded across the car's width.
    const profile = new THREE.Shape();
    profile.moveTo(-2.15, 0.32);
    profile.lineTo(-2.2, 0.82);
    profile.lineTo(-1.2, 0.92);
    profile.lineTo(1.0, 0.9);
    profile.lineTo(2.05, 0.7);
    profile.lineTo(2.18, 0.32);
    profile.lineTo(-2.15, 0.32);
    const bodyGeo = new THREE.ExtrudeGeometry(profile, { depth: 1.86, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1 });
    bodyGeo.translate(0, 0, -0.93);
    bodyGeo.rotateY(-Math.PI / 2);
    const body = new THREE.Mesh(bodyGeo, mat(color));

    const cabin = new THREE.Shape();
    cabin.moveTo(-1.35, 0.9);
    cabin.lineTo(-0.85, 1.42);
    cabin.lineTo(0.25, 1.45);
    cabin.lineTo(1.0, 0.9);
    cabin.lineTo(-1.35, 0.9);
    const cabinGeo = new THREE.ExtrudeGeometry(cabin, { depth: 1.56, bevelEnabled: false });
    cabinGeo.translate(0, 0, -0.78);
    cabinGeo.rotateY(-Math.PI / 2);
    const glass = new THREE.Mesh(cabinGeo, mat(0x1a2433, { roughness: 0.1, metalness: 0.6 }));

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.06, 1.05), mat(color));
    roof.position.set(0, 1.46, -0.3);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 4.0), mat(0xffffff));
    stripe.position.set(0, 0.93, 0.05);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.07, 0.42), mat(0x111111));
    wing.position.set(0, 1.18, -2.0);
    const posts = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.08), mat(0x111111));
    posts.position.set(0, 1.0, -2.0);

    this.tilt.add(body, glass, roof, stripe, wing, posts);

    if (!ghost) {
      const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d0, emissiveIntensity: 1.5 });
      this.tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0.6 });
      for (const x of [-0.65, 0.65]) {
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.05), head);
        hl.position.set(x, 0.66, 2.2);
        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.05), this.tailMat);
        tl.position.set(x, 0.74, -2.23);
        this.tilt.add(hl, tl);
      }
      // Boost flames
      const flameGeo = new THREE.ConeGeometry(0.17, 1.2, 8);
      flameGeo.rotateX(-Math.PI / 2);
      flameGeo.translate(0, 0, -0.6);
      const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa31a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
      for (const x of [-0.42, 0.42]) {
        const f = new THREE.Mesh(flameGeo, flameMat);
        f.position.set(x, 0.45, -2.22);
        f.visible = false;
        this.flames.push(f);
        this.tilt.add(f);
      }
    } else {
      this.tailMat = new THREE.MeshStandardMaterial();
    }

    // Wheels
    const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.32, 14);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.34, 8);
    rimGeo.rotateZ(Math.PI / 2);
    const tireMat = mat(0x1b1b1b, { roughness: 0.9 });
    const rimMat = mat(0xc9ced6, { metalness: 0.8, roughness: 0.3 });
    for (const [x, z] of [
      [0.92, 1.35],
      [-0.92, 1.35],
      [0.92, -1.35],
      [-0.92, -1.35],
    ]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.38, z);
      const wheel = new THREE.Group();
      wheel.add(new THREE.Mesh(tireGeo, tireMat), new THREE.Mesh(rimGeo, rimMat));
      pivot.add(wheel);
      this.tilt.add(pivot);
      this.wheels.push(wheel);
      if (z > 0) this.frontPivots.push(pivot);
    }

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = shadows && !ghost && o.material !== this.flames[0]?.material;
        if (ghost) o.renderOrder = 2;
      }
    });
  }

  update(pose: Pose, car: CarState, braking: boolean, time: number): void {
    this.root.position.set(pose.x, pose.y, pose.z);
    this.root.rotation.y = pose.yaw;
    // Domain: pitch > 0 nose up, roll > 0 right side up (right = local -X).
    this.tilt.rotation.set(-(car.pitch + car.flipPitch), 0, -(car.roll + car.flipRoll), 'XZY');
    // Body roll in corners and squat for feel (visual only).
    if (car.grounded) {
      this.tilt.rotation.z += car.yawRate * 0.035;
    }
    for (const w of this.wheels) w.rotation.x = car.wheelSpin;
    for (const p of this.frontPivots) p.rotation.y = -car.steerAngle;
    for (const f of this.flames) {
      f.visible = car.boosting;
      const s = 0.8 + Math.sin(time * 60 + f.position.x * 10) * 0.25;
      f.scale.set(1, 1, s);
    }
    this.tailMat.emissiveIntensity = braking ? 2.5 : 0.6;
  }
}
