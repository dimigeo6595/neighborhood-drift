import * as THREE from 'three';
import type { CarState } from '../../domain/car/CarState';
import type { Pose } from '../../application/Game';
import { approach, wrapAngle } from '../../domain/math/vec';

/**
 * Chase camera. It trails the direction of TRAVEL rather than the car's nose,
 * which is what makes drifts read on screen: you see the car sliding sideways.
 * FOV widens with speed and boost for a sense of velocity.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = 0;
  private height = 2.9;
  private shake = 0;
  private fov = 68;
  private readonly target = new THREE.Vector3();
  private initialized = false;
  orbit = false;
  private orbitAngle = 0;

  constructor(
    aspect: number,
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    this.camera = new THREE.PerspectiveCamera(68, aspect, 0.3, 2600);
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  snap(): void {
    this.initialized = false;
  }

  update(pose: Pose, car: CarState, dt: number): void {
    if (this.orbit) {
      // Menu: a high, slowly swinging chase shot behind the bot car (stays over the road).
      this.orbitAngle += dt * 0.3;
      const travel = Math.hypot(car.vel.x, car.vel.z) > 3 ? Math.atan2(car.vel.x, car.vel.z) : pose.yaw;
      const a = travel + Math.PI + Math.sin(this.orbitAngle) * 0.35;
      let r = 12;
      for (let d = 2; d <= r; d += 0.5) {
        if (this.heightAt(pose.x + Math.sin(a) * d, pose.z + Math.cos(a) * d) > pose.y + 5) {
          r = Math.max(4, d - 1);
          break;
        }
      }
      const tx = pose.x + Math.sin(a) * r;
      const tz = pose.z + Math.cos(a) * r;
      const k = Math.min(1, dt * 3);
      this.camera.position.x += (tx - this.camera.position.x) * k;
      this.camera.position.y += (pose.y + 6.5 - this.camera.position.y) * k;
      this.camera.position.z += (tz - this.camera.position.z) * k;
      this.camera.lookAt(pose.x, pose.y + 1, pose.z);
      return;
    }

    const speed = Math.hypot(car.vel.x, car.vel.z);
    const velYaw = Math.atan2(car.vel.x, car.vel.z);
    // Blend between nose and travel direction; at low speed trust the nose.
    const blend = Math.min(1, speed / 15) * 0.55;
    const desiredYaw = pose.yaw + wrapAngle(velYaw - pose.yaw) * blend;
    if (!this.initialized) {
      this.yaw = pose.yaw;
      this.initialized = true;
    }
    this.yaw += wrapAngle(desiredYaw - this.yaw) * (1 - Math.exp(-6 * dt));

    let dist = 7.2 + speed * 0.035;
    const targetHeight = car.grounded ? 2.6 + speed * 0.01 : 3.6;
    this.height = approach(this.height, targetHeight, 3, dt);
    const cy = pose.y + this.height;
    // Don't let the camera end up inside a building: pull it in towards the car.
    for (let d = 1.5; d <= dist; d += 0.75) {
      if (this.heightAt(pose.x - Math.sin(this.yaw) * d, pose.z - Math.cos(this.yaw) * d) > cy - 0.4) {
        dist = Math.max(2.5, d - 0.75);
        break;
      }
    }
    const cx = pose.x - Math.sin(this.yaw) * dist;
    const cz = pose.z - Math.cos(this.yaw) * dist;

    this.shake = approach(this.shake, 0, 6, dt);
    const s = this.shake * 0.35;
    this.camera.position.set(cx + (Math.random() - 0.5) * s, cy + (Math.random() - 0.5) * s, cz + (Math.random() - 0.5) * s);

    this.target.set(pose.x + Math.sin(this.yaw) * 4, pose.y + 1.3, pose.z + Math.cos(this.yaw) * 4);
    this.camera.lookAt(this.target);

    const fast = car.boosting || car.turboTime > 0 ? 9 : 0;
    this.fov = approach(this.fov, 66 + Math.min(speed, 70) * 0.2 + fast, 4, dt);
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
  }
}
