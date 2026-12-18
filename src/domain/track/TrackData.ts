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
  /** Ground patches drawn over the base ground (park dirt, grass, stone paving). */
  areas?: Area[];
  /** Solid things that are not buildings: parked cars, kiosks... (collide like walls). */
  obstacles?: Obstacle[];
  /** Scenery (visual only): parked cars, trees, lamps, benches, poles... */
  props?: Prop[];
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
  /** Pedestrian street: paved, no lane markings. */
  ped?: boolean;
}

export interface Barrier {
  a: Vec2;
  b: Vec2;
  /** Collision only: hidden where it runs along a building wall anyway. */
  hidden?: boolean;
}

export type AreaKind = 'dirt' | 'grass' | 'paving' | 'stone';

export interface Area {
  kind: AreaKind;
  polygon: Vec2[];
}

export interface Obstacle {
  footprint: Vec2[];
  height: number;
}

export type PropKind =
  | 'car' | 'van' | 'lamp' | 'bench' | 'kiosk' | 'parasol' | 'table'
  | 'pine' | 'orange' | 'cypress' | 'palm' | 'olive'
  | 'hedge' | 'fence' | 'slide' | 'swing' | 'spring' | 'bin' | 'pole' | 'planter';

/** One piece of scenery. h = heading (rad), s = size/length (m), c = colour (0xRRGGBB). */
export interface Prop {
  k: PropKind;
  x: number;
  z: number;
  h?: number;
  s?: number;
  c?: number;
}

export interface Building {
  footprint: Vec2[];
  height: number;
  /** Index into the renderer's facade palette. */
  style: number;
  /** Red-tiled hip roof instead of a flat concrete one. */
  roof?: 'flat' | 'tiled';
  /** Ground floor is a shop front. */
  shop?: boolean;
  /** Facade variant: 0 = balconies, 1 = balconies with tent awnings. */
  facade?: number;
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
