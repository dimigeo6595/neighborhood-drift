/**
 * Minimal OpenStreetMap XML (.osm) parser. No DOM needed, so it runs both in the
 * browser and in Node (import script, tests). It only reads what the game uses:
 * nodes (id, lat, lon, tags), ways (node refs, tags) and the bounds.
 */
export interface OsmNode {
  id: string;
  lat: number;
  lon: number;
  tags: Record<string, string>;
}

export interface OsmWay {
  id: string;
  refs: string[];
  tags: Record<string, string>;
}

export interface OsmData {
  bounds?: { minLat: number; minLon: number; maxLat: number; maxLon: number };
  nodes: Map<string, OsmNode>;
  ways: OsmWay[];
}

const attr = (s: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(s);
  return m ? decodeEntities(m[1]) : undefined;
};

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseTags(body: string): Record<string, string> {
  const tags: Record<string, string> = {};
  const re = /<tag\s([^>]*?)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const k = attr(' ' + m[1], 'k');
    const v = attr(' ' + m[1], 'v');
    if (k !== undefined && v !== undefined) tags[k] = v;
  }
  return tags;
}

export function parseOsm(xml: string): OsmData {
  const nodes = new Map<string, OsmNode>();
  const ways: OsmWay[] = [];
  let bounds: OsmData['bounds'];

  const b = /<bounds\s([^>]*)\/?>/.exec(xml);
  if (b) {
    const a = ' ' + b[1];
    bounds = {
      minLat: Number(attr(a, 'minlat')),
      minLon: Number(attr(a, 'minlon')),
      maxLat: Number(attr(a, 'maxlat')),
      maxLon: Number(attr(a, 'maxlon')),
    };
  }

  // Nodes: either self-closing <node .../> or <node ...> <tag/>... </node>
  const nodeRe = /<node\s([^>]*?)(\/>|>([\s\S]*?)<\/node>)/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml))) {
    const a = ' ' + m[1];
    const id = attr(a, 'id');
    const lat = attr(a, 'lat');
    const lon = attr(a, 'lon');
    if (!id || lat === undefined || lon === undefined) continue;
    nodes.set(id, { id, lat: Number(lat), lon: Number(lon), tags: m[3] ? parseTags(m[3]) : {} });
  }

  const wayRe = /<way\s([^>]*?)>([\s\S]*?)<\/way>/g;
  while ((m = wayRe.exec(xml))) {
    const id = attr(' ' + m[1], 'id');
    if (!id) continue;
    const refs: string[] = [];
    const ndRe = /<nd\s[^>]*?ref="([^"]+)"/g;
    let n: RegExpExecArray | null;
    while ((n = ndRe.exec(m[2]))) refs.push(n[1]);
    ways.push({ id, refs, tags: parseTags(m[2]) });
  }

  return { bounds, nodes, ways };
}
