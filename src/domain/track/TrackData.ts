import type { Vec2 } from '../math/vec';

/**
 * TrackData is the serializable description of a level (think: a DTO / JSON document).
 *
 * It is produced by a TrackSource (procedural generator today, OpenStreetMap importer later)
 * and consumed by TrackWorld (collision/height queries) and by the renderer.
 * Nothing in here knows how it is drawn or simulated.
 */
export interface TrackData {
  id: string;
  name: string;
  /** Short description shown in the menu. */
  subtitle: string;
  start: { pos: Vec2; heading: number };
  /** Centerline of the intended route (minimap, reference bot). */
  route: Vec2[];
  /** Ordered gates. The LAST gate is the finish line. */
  gates: Gate[];
  roads: Road[];
  buildings: Building[];
  ramps: Ramp[];
  boostPads: BoostPad[];
  /** Track limits: solid barriers (Trackmania-style) that keep you on the route. */
  barriers: Barrier[];
  trees: Vec2[];
  /** Paved pedestrian squares (rendered as paving; drivable like any open ground). */
  plazas?: Vec2[][];
  /** Playable area; outside of it there are invisible walls. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Medal thresholds in milliseconds (lower is better). */
  medals: Medals;
}

export interface Gate {
  a: Vec2;
  b: Vec2;
}

export interface Road {
  points: Vec2[];
  width: number;
  /** Main roads get lane markings. */
  major: boolean;
}

export interface Barrier {
  a: Vec2;
  b: Vec2;
}

export interface Building {
  footprint: Vec2[];
  height: number;
  /** Index into the renderer's facade palette. */
  style: number;
}

export type RampKind = 'kicker' | 'bump';

/**
 * A kicker rises linearly from 0 to `height` along `heading` and then drops (launches you).
 * A bump rises and falls smoothly (drivable from both sides).
 */
export interface Ramp {
  kind: RampKind;
  center: Vec2;
  heading: number;
  length: number;
  width: number;
  height: number;
}

export interface BoostPad {
  center: Vec2;
  heading: number;
  length: number;
  width: number;
}

export interface Medals {
  author: number;
  gold: number;
  silver: number;
  bronze: number;
}

export type MedalName = keyof Medals | 'none';

export function medalFor(timeMs: number, medals: Medals): MedalName {
  if (timeMs <= medals.author) return 'author';
  if (timeMs <= medals.gold) return 'gold';
  if (timeMs <= medals.silver) return 'silver';
  if (timeMs <= medals.bronze) return 'bronze';
  return 'none';
}
