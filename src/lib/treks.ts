import type { Network, NetworkPoi } from './network';
import type { Poi } from './trail';

/** One trail's config file, treks/<id>.json (also read by the fetch scripts). */
export interface TrekConfig {
  id: string;
  name: string;
  region: string; // trek-picker section, e.g. "Scotland" or "Camino de Santiago"
  tagline: string; // one line under the name in the trek picker
  emblem: string; // icon file treks/emblems/<emblem>.svg
  accent: string; // hex color for the trail line, the emblem's background, and picker touches
  country: string[]; // ISO 3166-1 alpha-2 codes the trail passes through
  language: string; // preferred POI name language: "gl" picks name:gl, falling back to the plain name tag
  units: 'imperial' | 'metric'; // default units for a new plan
  from: string; // start of the forward direction
  to: string; // end of the forward direction
  direction: { forward: string; reverse: string }; // direction-toggle labels
  reversible?: boolean; // false hides the direction toggle (e.g. the Camino, walked to Santiago)
  defaultStops: string[]; // the first route's default stops, resolved against candidate stops
  // pick the trek, then one of its routes (the first is the default)
  routes: {
    id: string;
    name: string;
    relation?: number; // OSM route or superroute; absent with startOn
    start: { lat: number; lon: number };
    trimStart?: boolean; // the relation runs on before start: drop that part
    startOn?: string; // a later start on this route's line, e.g. the Francés from Sarria
    excludeRelations?: number[]; // child relations OSM mis-tags as main line
    role?: string; // build from the relation's ways with this role, e.g. "alternative"
    continueOn?: string; // route this one joins at its end and follows to the finish
    from?: string; // defaults to the trek's from/to/defaultStops
    to?: string;
    defaultStops?: string[];
  }[];
  // the only variants the app offers; other OSM alternatives stay out of the data
  variants?: {
    id: string;
    name: string;
    route?: string; // defaults to the first route
    relation: number;
    excludeRelations?: number[];
    role?: string;
    near?: { lat: number; lon: number }; // only the relation's stretch nearest this point
    ways?: number[]; // OSM ways it needs that are mapped only in another relation
    excludeWays?: number[]; // relation ways to leave out, such as a roadside alternative
  }[];
  lodging: string[]; // tourism=* values that count as lodging; ones named "Albergue …" get subtype albergue
  placeTypes?: string[]; // place=* values shown as towns (default: city, town, village, hamlet)
  poiMaxDistM?: Partial<Record<Poi['kind'], number>>; // how far off-trail a kind may be (default 2500 m, distilleries 5000 m)
  poiKinds: Poi['kind'][]; // which POI layers the trail has
  xuntaAlbergues?: boolean; // fetch-pois merges Galicia's official albergue register
  rnalHostels?: boolean; // fetch-pois merges the hostels in Portugal's register of local lodging
  cylAlbergues?: boolean; // fetch-pois merges Castilla y León's register of tourist albergues
  // lodging split into a primary filter (these subtypes, under this label) and "Other lodging";
  // the hints explain each filter in a tooltip on its map chip
  primaryLodging?: { label: string; subtypes: string[]; hint?: string; otherHint?: string };
}

export type TrekId = string;

/** A trek's config plus its generated data, available once loadTrekData() resolves. */
export interface Trek extends TrekConfig {
  network: Network;
  pois: NetworkPoi[];
}

// configs are small and bundled; each trek's trail and POI data is its own
// chunk, fetched the first time the trek is opened
const configs = import.meta.glob<TrekConfig>('../../treks/*.json', { eager: true, import: 'default' });
const networkLoaders = import.meta.glob<Network>('../data/*/network.json', { import: 'default' });
const poiLoaders = import.meta.glob<NetworkPoi[]>('../data/*/pois.json', { import: 'default' });

export const TREKS: Record<TrekId, TrekConfig> = Object.fromEntries(
  Object.values(configs).map(cfg => [cfg.id, cfg]),
);

const loaded = new Map<TrekId, Promise<Trek>>();
const ready = new Map<TrekId, Trek>();

/** Fetch a trek's trail and POIs (once); resolves to the full trek. */
export function loadTrekData(id: TrekId): Promise<Trek> {
  let p = loaded.get(id);
  if (!p) {
    const network = networkLoaders[`../data/${id}/network.json`];
    const pois = poiLoaders[`../data/${id}/pois.json`];
    // a new trail's config can land before its data is generated
    if (!network || !pois)
      return Promise.reject(
        new Error(`trek "${id}" has no generated data; run scripts/fetch-trail.mjs and fetch-pois.mjs ${id}`),
      );
    p = Promise.all([network(), pois()]).then(([network, pois]) => {
      const trek = { ...TREKS[id], network, pois };
      ready.set(id, trek);
      return trek;
    });
    // a failed fetch (e.g. offline) must not stick: the next open retries
    p.catch(() => loaded.delete(id));
    loaded.set(id, p);
  }
  return p;
}

/** POIs open on `today` (local date): a temporarily closed one comes back on its closedUntil date. */
export function openPois<P extends { closedUntil?: string }>(pois: P[], today = new Date()): P[] {
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  return pois.filter(p => !p.closedUntil || p.closedUntil <= day);
}

/** A trek whose data has already loaded. */
export function trekData(id: TrekId): Trek {
  const trek = ready.get(id);
  if (!trek) throw new Error(`trek "${id}" data is not loaded yet; await loadTrekData() first`);
  return trek;
}

export const isTrekLoaded = (id: TrekId) => ready.has(id);

/** Add a trek with its data in hand (tests use it for fixture networks). */
export function registerTrek(trek: Trek): void {
  TREKS[trek.id] = trek;
  ready.set(trek.id, trek);
  loaded.set(trek.id, Promise.resolve(trek));
}

export type Route = TrekConfig['routes'][number];
export const routeOf = (trek: TrekConfig, routeId?: string): Route =>
  trek.routes.find(r => r.id === routeId) ?? trek.routes[0];
/** Start, end, and default stops of a route: its own, else the trek's. */
export const routeEnds = (trek: TrekConfig, routeId?: string) => {
  const r = routeOf(trek, routeId);
  const main = r === trek.routes[0];
  return {
    from: r.from ?? trek.from,
    to: r.to ?? trek.to,
    defaultStops: r.defaultStops ?? (main ? trek.defaultStops : []),
  };
};
export const isReversible = (trek: TrekConfig) => trek.reversible !== false;

export const DEFAULT_TREK: TrekId = 'speyside';
// the default trek first, then the rest by name
export const TREK_LIST = Object.values(TREKS).sort((a, b) =>
  a.id === DEFAULT_TREK ? -1 : b.id === DEFAULT_TREK ? 1 : a.name.localeCompare(b.name),
);
export const isTrekId = (v: unknown): v is TrekId => typeof v === 'string' && v in TREKS;

/** Trek-picker sections: regions in the order their first trek appears in TREK_LIST. */
export const TREK_REGIONS = [...new Set(TREK_LIST.map(t => t.region))].map(region => ({
  region,
  treks: TREK_LIST.filter(t => t.region === region),
}));

const emblems = import.meta.glob<string>('../../treks/emblems/*.svg', { eager: true, query: '?url', import: 'default' });
/** URL of a trek's emblem icon. */
export const emblemUrl = (trek: TrekConfig): string | undefined => emblems[`../../treks/emblems/${trek.emblem}.svg`];
