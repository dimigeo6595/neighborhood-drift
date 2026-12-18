/**
 * Converts an OpenStreetMap export (.osm) into a game track (JSON).
 *
 *   npm run import-osm -- map.osm --id kypseli --name "Κυψέλη Sprint" \
 *       [--subtitle "..."] [--length 1300] [--seed 7] \
 *       [--waypoints "37.99,23.74;37.995,23.741;..."]   route through these coordinates
 *       [--via 360600637,270935200,...]                  route through these OSM node ids (exact)
 *       [--no-plaza-cut]                                 never drive across squares
 *       [--scene plateia-makrygianni]                    add a hand-made scene from scripts/scenes/
 *
 * Writes src/data/tracks/<id>.json. Done at build time (not in the browser), so the
 * game ships only the compact result, and medal times are calibrated once by the bot.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseOsm } from '../src/infrastructure/tracks/osm/OsmParser';
import { buildTrackFromOsm, type LatLon } from '../src/infrastructure/tracks/osm/OsmTrackBuilder';

const args = process.argv.slice(2);
const flags = new Set(['--no-plaza-cut']);
const file = args.find((a, i) => !a.startsWith('--') && (!args[i - 1]?.startsWith('--') || flags.has(args[i - 1])));
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (!file || !opt('id')) {
  console.error('usage: import-osm <file.osm> --id <id> --name <name> [--subtitle s] [--length m] [--seed n] [--waypoints "lat,lon;..."]');
  process.exit(1);
}

const waypoints: LatLon[] | undefined = opt('waypoints')
  ?.split(';')
  .map((p) => p.split(',').map(Number))
  .map(([lat, lon]) => ({ lat, lon }));

const viaNodes = opt('via')?.split(',').map((x) => x.trim());
const sceneName = opt('scene');
const scene = sceneName ? (await import(`./scenes/${sceneName}.ts`)).default : undefined;

const t0 = Date.now();
const osm = parseOsm(readFileSync(file, 'utf8'));
const track = buildTrackFromOsm(osm, {
  id: opt('id')!,
  name: opt('name') ?? opt('id')!,
  subtitle: opt('subtitle') ?? 'Πραγματική γειτονιά · δεδομένα © OpenStreetMap contributors',
  targetLength: opt('length') ? Number(opt('length')) : undefined,
  seed: opt('seed') ? Number(opt('seed')) : undefined,
  waypoints,
  viaNodes,
  plazaCut: !args.includes('--no-plaza-cut'),
  scene,
});
const out = `src/data/tracks/${track.id}.json`;
writeFileSync(out, JSON.stringify(track));
const len = track.route.reduce((a, p, i, r) => (i ? a + Math.hypot(p.x - r[i - 1].x, p.z - r[i - 1].z) : 0), 0);
console.log(
  `${out}: ${Math.round(len)} m route, ${track.gates.length - 1} checkpoints, ` +
    `${track.ramps.length} ramps, ${track.boostPads.length} pads, ${track.buildings.length} buildings, ` +
    `${track.roads.length} roads, ${track.props?.length ?? 0} props, ${track.obstacles?.length ?? 0} obstacles · ` +
    `author ${track.medals.author} ms · ${Date.now() - t0} ms`,
);
