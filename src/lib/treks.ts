import type { Poi, TrailPoint } from './trail';

/** One trail's config file, treks/<id>.json (also read by the fetch scripts). */
export interface TrekConfig {
  id: string;
  name: string;
  country: string[]; // ISO 3166-1 alpha-2 codes the trail passes through
  language: string; // preferred POI name language, e.g. "en" picks name:en over name
  units: 'imperial' | 'metric'; // default units for a new plan
  from: string; // start of the forward direction
  to: string; // end of the forward direction
  direction: { forward: string; reverse: string }; // direction-toggle labels
  defaultStops: string[]; // names resolved against the trek's candidate stops
  routes: {
    id: string;
    name: string;
    relation: number; // OSM route or superroute
    start: { lat: number; lon: number };
    excludeRelations?: number[]; // child relations OSM mis-tags as main line
  }[];
  lodging: string[]; // tourism=* values that count as lodging
  poiKinds: Poi['kind'][]; // which POI layers the trail has
}

export type TrekId = string;

/** A trek's config plus its generated data, available once loadTrekData() resolves. */
export interface Trek extends TrekConfig {
  trail: TrailPoint[];
  pois: Poi[];
}

// configs are small and bundled; each trek's trail and POI data is its own
// chunk, fetched the first time the trek is opened
const configs = import.meta.glob<TrekConfig>('../../treks/*.json', { eager: true, import: 'default' });
const trailLoaders = import.meta.glob<TrailPoint[]>('../data/*/trail.json', { import: 'default' });
const poiLoaders = import.meta.glob<Poi[]>('../data/*/pois.json', { import: 'default' });

export const TREKS: Record<TrekId, TrekConfig> = Object.fromEntries(
  Object.values(configs).map(cfg => [cfg.id, cfg]),
);

const loaded = new Map<TrekId, Promise<Trek>>();
const ready = new Map<TrekId, Trek>();

/** Fetch a trek's trail and POIs (once); resolves to the full trek. */
export function loadTrekData(id: TrekId): Promise<Trek> {
  let p = loaded.get(id);
  if (!p) {
    p = Promise.all([
      trailLoaders[`../data/${id}/trail.json`](),
      poiLoaders[`../data/${id}/pois.json`](),
    ]).then(([trail, pois]) => {
      const trek = { ...TREKS[id], trail, pois };
      ready.set(id, trek);
      return trek;
    });
    // a failed fetch (e.g. offline) must not stick: the next open retries
    p.catch(() => loaded.delete(id));
    loaded.set(id, p);
  }
  return p;
}

/** A trek whose data has already loaded. */
export function trekData(id: TrekId): Trek {
  const trek = ready.get(id);
  if (!trek) throw new Error(`trek "${id}" data is not loaded yet; await loadTrekData() first`);
  return trek;
}

export const isTrekLoaded = (id: TrekId) => ready.has(id);

export const DEFAULT_TREK: TrekId = 'speyside';
// the default trek first, then the rest by name
export const TREK_LIST = Object.values(TREKS).sort((a, b) =>
  a.id === DEFAULT_TREK ? -1 : b.id === DEFAULT_TREK ? 1 : a.name.localeCompare(b.name),
);
export const isTrekId = (v: unknown): v is TrekId => typeof v === 'string' && v in TREKS;
