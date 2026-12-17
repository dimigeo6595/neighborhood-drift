import type { TrackData } from '../domain/track/TrackData';

/**
 * Ports (interfaces) the application depends on. Infrastructure provides the adapters.
 * Same idea as depending on IRepository in ASP.NET Core and registering
 * a concrete implementation in Program.cs.
 */

/** Where a level comes from: procedural generator, OpenStreetMap import, JSON file, editor... */
export interface TrackSource {
  load(): Promise<TrackData>;
}

/** Persisted personal bests and their ghosts. */
export interface RecordStore {
  getBest(trackId: string): StoredRecord | undefined;
  saveBest(trackId: string, record: StoredRecord): void;
}

export interface StoredRecord {
  timeMs: number;
  splitsMs: number[];
  /** Base64-encoded replay commands. */
  replay: string;
}
