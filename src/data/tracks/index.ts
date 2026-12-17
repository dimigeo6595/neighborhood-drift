import type { TrackSource } from '../../application/ports';
import type { TrackData } from '../../domain/track/TrackData';
import { ProceduralNeighborhoodSource } from '../../infrastructure/tracks/ProceduralNeighborhoodSource';

export interface TrackEntry {
  id: string;
  label: string;
  source: TrackSource;
}

/** Lazily loads a generated track JSON, so each map is only downloaded when chosen. */
const json = (load: () => Promise<{ default: unknown }>): TrackSource => ({
  load: async () => (await load()).default as TrackData,
});

/**
 * Track registry. Generated real-world tracks (npm run import-osm) are added here.
 * The first entry is the default.
 */
export const TRACKS: TrackEntry[] = [
  { id: 'demo', label: 'Δοκιμαστική γειτονιά', source: new ProceduralNeighborhoodSource() },
];
void json;
