import type { TrackSource } from '../../application/ports';
import type { TrackData } from '../../domain/track/TrackData';
import { ProceduralNeighborhoodSource } from '../../infrastructure/tracks/ProceduralNeighborhoodSource';

export interface TrackEntry {
  id: string;
  label: string;
  source: TrackSource;
}

/**
 * Generated real-world tracks (npm run import-osm) are discovered automatically:
 * every JSON file in this folder becomes a track, loaded lazily when chosen.
 * Note: *.json here is git-ignored by default, because a real map shows where someone lives.
 */
const generated = import.meta.glob<{ default: TrackData }>('./*.json');

const LABELS: Record<string, string> = {
  'plateia-makrygianni': 'Πλατεία Μακρυγιάννη',
};

export const TRACKS: TrackEntry[] = [
  ...Object.entries(generated).map(([path, load]) => {
    const id = path.replace(/^\.\/|\.json$/g, '');
    return { id, label: LABELS[id] ?? id, source: { load: async () => (await load()).default } };
  }),
  { id: 'demo', label: 'Δοκιμαστική γειτονιά', source: new ProceduralNeighborhoodSource() },
];
