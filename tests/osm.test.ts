import { describe, expect, it } from 'vitest';
import { parseOsm } from '../src/infrastructure/tracks/osm/OsmParser';
import { buildTrackFromOsm, roadWidth } from '../src/infrastructure/tracks/osm/OsmTrackBuilder';
import { TrackWorld } from '../src/domain/track/TrackWorld';
import { RaceSimulation } from '../src/domain/race/RaceSimulation';
import { ReferenceBot } from '../src/application/ReferenceBot';

/** A synthetic Athens-like .osm: an irregular 9x9 street grid with apartment blocks. */
function syntheticOsm(): string {
  const lat0 = 37.98;
  const lon0 = 23.73;
  const kz = 110540;
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320;
  const N = 9;
  const xs = [0];
  const zs = [0];
  for (let i = 1; i < N; i++) {
    xs.push(xs[i - 1] + 70 + ((i * 37) % 25));
    zs.push(zs[i - 1] + 65 + ((i * 53) % 20));
  }
  const nodes: string[] = [];
  const ways: string[] = [];
  let id = 1;
  const nodeAt = (x: number, z: number) => {
    const nid = id++;
    nodes.push(`<node id="${nid}" lat="${(lat0 - z / kz).toFixed(7)}" lon="${(lon0 + x / kx).toFixed(7)}" version="1"/>`);
    return nid;
  };
  const grid: number[][] = xs.map((x) => zs.map((z) => nodeAt(x, z)));
  // Streets: alternate widths/classes; one avenue.
  for (let j = 0; j < N; j++) {
    const refs = xs.map((_, i) => `<nd ref="${grid[i][j]}"/>`).join('');
    const hw = j === 4 ? 'secondary' : 'residential';
    ways.push(`<way id="${id++}">${refs}<tag k="highway" v="${hw}"/><tag k="name" v="Οδός ${j}"/></way>`);
  }
  for (let i = 0; i < N; i++) {
    const refs = zs.map((_, j) => `<nd ref="${grid[i][j]}"/>`).join('');
    ways.push(`<way id="${id++}">${refs}<tag k="highway" v="${i === 3 ? 'tertiary' : 'residential'}"/></way>`);
  }
  // A narrow service lane and a footway (footway must be ignored).
  ways.push(`<way id="${id++}"><nd ref="${grid[1][1]}"/><nd ref="${grid[2][2]}"/><tag k="highway" v="footway"/></way>`);
  // Buildings: one block per cell, set back from the streets.
  for (let i = 0; i < N - 1; i++) {
    for (let j = 0; j < N - 1; j++) {
      const x0 = xs[i] + 7, x1 = xs[i + 1] - 7, z0 = zs[j] + 7, z1 = zs[j + 1] - 7;
      const c = [nodeAt(x0, z0), nodeAt(x1, z0), nodeAt(x1, z1), nodeAt(x0, z1)];
      const levels = (i + j) % 3 === 0 ? '<tag k="building:levels" v="6"/>' : '';
      ways.push(`<way id="${id++}">${[...c, c[0]].map((r) => `<nd ref="${r}"/>`).join('')}<tag k="building" v="apartments"/>${levels}</way>`);
    }
  }
  // A mapping error: a building right on top of street 4.
  const bad = [nodeAt(xs[2] + 5, zs[4] - 3), nodeAt(xs[2] + 20, zs[4] - 3), nodeAt(xs[2] + 20, zs[4] + 3), nodeAt(xs[2] + 5, zs[4] + 3)];
  ways.push(`<way id="${id++}">${[...bad, bad[0]].map((r) => `<nd ref="${r}"/>`).join('')}<tag k="building" v="yes"/></way>`);
  nodes.push(`<node id="${id++}" lat="${lat0 - 100 / kz}" lon="${lon0 + 100 / kx}"><tag k="natural" v="tree"/></node>`);

  const maxLat = lat0 + 30 / kz, minLat = lat0 - (zs[N - 1] + 30) / kz;
  const minLon = lon0 - 30 / kx, maxLon = lon0 + (xs[N - 1] + 30) / kx;
  return `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6" generator="test">
 <bounds minlat="${minLat}" minlon="${minLon}" maxlat="${maxLat}" maxlon="${maxLon}"/>
 ${nodes.join('\n ')}
 ${ways.join('\n ')}
</osm>`;
}

describe('OSM import', () => {
  const osm = parseOsm(syntheticOsm());

  it('parses nodes, ways, tags and bounds', () => {
    expect(osm.bounds).toBeDefined();
    expect(osm.nodes.size).toBeGreaterThan(300);
    expect(osm.ways.some((w) => w.tags.highway === 'secondary')).toBe(true);
    expect(osm.ways.some((w) => w.tags.name === 'Οδός 3')).toBe(true);
    expect([...osm.nodes.values()].some((n) => n.tags.natural === 'tree')).toBe(true);
  });

  it('uses real-world road widths', () => {
    expect(roadWidth({ highway: 'residential' })).toBeLessThan(roadWidth({ highway: 'secondary' }));
    expect(roadWidth({ highway: 'residential', width: '4.2' })).toBe(4.2);
    expect(roadWidth({ highway: 'tertiary', lanes: '2' })).toBeCloseTo(6.4);
  });

  const track = buildTrackFromOsm(osm, { id: 'test', name: 'Test', subtitle: '', targetLength: 1200, seed: 3 });

  it('builds a complete track with limits, gates and features', () => {
    console.log(
      'osm track: route pts',
      track.route.length,
      'gates',
      track.gates.length,
      'ramps',
      track.ramps.map((r) => r.kind).join(','),
      'pads',
      track.boostPads.length,
      'buildings',
      track.buildings.length,
      'medals',
      JSON.stringify(track.medals),
    );
    expect(track.roads.length).toBe(18); // footway ignored
    expect(track.barriers.length).toBeGreaterThan(4);
    expect(track.gates.length).toBeGreaterThanOrEqual(4);
    expect(track.buildings.length).toBe(64); // the misplaced building was dropped
    expect(track.medals.author).toBeGreaterThan(10000);
    expect(track.medals.author).toBeLessThan(track.medals.bronze);
  });

  it('is finishable by the reference bot', () => {
    const sim = new RaceSimulation(new TrackWorld(track));
    const bot = new ReferenceBot(track.route, 1);
    for (let i = 0; i < 120 * 200 && !sim.finished; i++) sim.step(bot.command(sim));
    expect(sim.finished).toBe(true);
  });

  it('can route through explicit waypoints', () => {
    const kz = 110540;
    const kx = Math.cos((37.98 * Math.PI) / 180) * 111320;
    const t = buildTrackFromOsm(osm, {
      id: 'wp',
      name: 'WP',
      subtitle: '',
      waypoints: [
        { lat: 37.98 - 140 / kz, lon: 23.73 + 150 / kx },
        { lat: 37.98 - 140 / kz, lon: 23.73 + 450 / kx },
        { lat: 37.98 - 420 / kz, lon: 23.73 + 450 / kx },
      ],
    });
    expect(t.route.length).toBeGreaterThanOrEqual(3);
    const sim = new RaceSimulation(new TrackWorld(t));
    const bot = new ReferenceBot(t.route, 1);
    for (let i = 0; i < 120 * 120 && !sim.finished; i++) sim.step(bot.command(sim));
    expect(sim.finished).toBe(true);
  });
});
