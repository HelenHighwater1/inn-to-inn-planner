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

export interface Trek extends TrekConfig {
  trail: TrailPoint[];
  pois: Poi[];
}

const configs = import.meta.glob<TrekConfig>('../../treks/*.json', { eager: true, import: 'default' });
const trails = import.meta.glob<TrailPoint[]>('../data/*/trail.json', { eager: true, import: 'default' });
const pois = import.meta.glob<Poi[]>('../data/*/pois.json', { eager: true, import: 'default' });

export const TREKS: Record<TrekId, Trek> = Object.fromEntries(
  Object.values(configs).map(cfg => [
    cfg.id,
    { ...cfg, trail: trails[`../data/${cfg.id}/trail.json`], pois: pois[`../data/${cfg.id}/pois.json`] },
  ]),
);

export const DEFAULT_TREK: TrekId = 'speyside';
// the default trek first, then the rest by name
export const TREK_LIST = Object.values(TREKS).sort((a, b) =>
  a.id === DEFAULT_TREK ? -1 : b.id === DEFAULT_TREK ? 1 : a.name.localeCompare(b.name),
);
export const isTrekId = (v: unknown): v is TrekId => typeof v === 'string' && v in TREKS;
