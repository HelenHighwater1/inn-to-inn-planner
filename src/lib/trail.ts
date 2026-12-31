import {
  pathSegments,
  poisOnPath,
  resolvePath,
  routeVariants,
  type ResolvedPath,
  type Variant,
} from './network';
import { openPois, routeOf, trekData, type Trek, type TrekId } from './treks';

export interface TrailPoint {
  lat: number;
  lon: number;
  ele: number;
  cumDistKm: number;
}

export interface Poi {
  id: string;
  name: string | null;
  kind: 'accommodation' | 'food' | 'town' | 'distillery';
  subtype: string;
  lat: number;
  lon: number;
  trailIdx: number; // fractional index into TRAIL
  distToTrailM: number;
  phone?: string;
  website?: string;
  imageUrl?: string;
  popular?: boolean; // distilleries: visitor tagging / web presence proxy
  beds?: number; // albergues: places in the official register
  publicAlbergue?: boolean; // part of Galicia's public Xacobeo albergue network
  closedUntil?: string; // YYYY-MM-DD: temporarily closed, hidden until this date (set by an override)
  googlePlaceId?: string; // Google place ID, for the Google card in popups (scripts/google-place-ids.mjs)
  detour?: { distM: number; coords: [number, number][] }; // foot-routed spur from the best trail junction
}

/** A map layer: a POI kind, or lodging outside a trek's primaryLodging (e.g. hotels on the Camino). */
export type PoiLayer = Poi['kind'] | 'otherLodging';

/** Which map layer (and chip) shows a POI. */
export function poiLayer(p: Poi): PoiLayer {
  const primary = activeTrek().primaryLodging;
  return p.kind === 'accommodation' && primary && !primary.subtypes.includes(p.subtype) ? 'otherLodging' : p.kind;
}

export interface Stop {
  id: string;
  trailIdx: number;
  name: string;
  kind: 'town' | 'accommodation' | 'custom';
  lodgingId?: string; // chosen accommodation POI for this overnight
  warn?: 'no-accommodation';
}

/** Named towns + accommodation near the trail — the snap targets for stop pins. */
const candidateStops = (pois: Poi[]) =>
  pois.filter(p => p.name && (p.kind === 'town' || p.kind === 'accommodation') && p.distToTrailM <= 2500);

// The active trek's dataset. These are `let` live bindings: setActiveTrek()
// swaps them in place so every importer sees the current trek's data. They are
// empty until the store activates the first trek (after its data has loaded).
let active: Trek | null = null;
let plan: { route: string; variants: string[]; path: ResolvedPath } | null = null;
/** Lodging within this along-trail distance of a stop counts as that night's lodging. */
export const LODGING_SNAP_KM = 3;

export let TRAIL: TrailPoint[] = [];
export let POIS: Poi[] = [];
export let TRAIL_KM = 0;
export let CANDIDATE_STOPS: Poi[] = [];

/** The active trail's bounding box as [west, south, east, north]. */
export const trailBounds = (): [number, number, number, number] => {
  const lons = TRAIL.map(p => p.lon);
  const lats = TRAIL.map(p => p.lat);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
};

export const activeTrek = (): Trek => {
  if (!active) throw new Error('no active trek; call setActiveTrek() first');
  return active;
};

/** The walked route, chosen variants, and flattened path of the active trek. */
export const activePlan = () => {
  if (!plan) throw new Error('no active trek; call setActiveTrek() first');
  return plan;
};

/** Variants the active route offers: config-listed ones whose segments are on it. */
export const availableVariants = (): Variant[] =>
  routeVariants(activeTrek().network, activePlan().route, (activeTrek().variants ?? []).map(v => v.id));

/** Where each chosen variant lies on the active path, as a trail-index range. */
export function activeVariantSpans(): { variant: Variant; from: number; to: number }[] {
  const net = activeTrek().network;
  const { variants, path } = activePlan();
  return net.variants
    .filter(v => variants.includes(v.id))
    .map(v => {
      const last = v.path[v.path.length - 1];
      return { variant: v, from: path.offsets[v.path[0]], to: path.offsets[last] + net.segments[last].length - 1 };
    });
}

/** Chosen variants a stretch of trail between two indices walks part of. */
export const variantsBetween = (a: number, b: number): Variant[] =>
  activeVariantSpans()
    .filter(s => s.from < Math.max(a, b) && s.to > Math.min(a, b))
    .map(s => s.variant);

/**
 * Make a loaded trek the active dataset (see loadTrekData), walking `route`
 * (default: the first) with the given variants swapped in.
 */
export function setActiveTrek(id: TrekId, route?: string, variants: string[] = []): void {
  active = trekData(id);
  const routeId = routeOf(active, route).id;
  const allowed = new Set((active.variants ?? []).map(v => v.id));
  const chosen = variants.filter(v => allowed.has(v));
  const path = resolvePath(active.network, pathSegments(active.network, routeId, chosen));
  // keep only variants that actually landed on the path (others may not be on this route)
  const applied = chosen.filter(v => active!.network.variants.find(x => x.id === v)?.path.every(s => s in path.offsets));
  plan = { route: routeId, variants: applied, path };
  TRAIL = path.trail;
  // dated each time a trek is opened, so a tab left open sees lodging reopen
  POIS = poisOnPath(openPois(active.pois), path);
  TRAIL_KM = TRAIL[TRAIL.length - 1].cumDistKm;
  CANDIDATE_STOPS = candidateStops(POIS);
}

const K = 111320;
const D2R = Math.PI / 180;
const xy = (lat: number, lon: number, lat0: number): [number, number] => [
  lon * K * Math.cos(lat0 * D2R),
  lat * K,
];

/** Project a lat/lon onto the trail polyline. Returns fractional trail index + distance. */
export function nearestOnTrail(lat: number, lon: number): { fracIdx: number; distM: number } {
  let best = { fracIdx: 0, distM: Infinity };
  const [px, py] = xy(lat, lon, lat);
  for (let i = 0; i < TRAIL.length - 1; i++) {
    const a = TRAIL[i];
    const b = TRAIL[i + 1];
    const [ax, ay] = xy(a.lat, a.lon, a.lat);
    const [bx, by] = xy(b.lat, b.lon, a.lat);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax + t * dx - px, ay + t * dy - py);
    if (d < best.distM) best = { distM: d, fracIdx: i + t };
  }
  return best;
}

/** Interpolated lat/lon at a fractional trail index. */
export function positionAt(fracIdx: number): { lat: number; lon: number } {
  const i = Math.max(0, Math.min(TRAIL.length - 2, Math.floor(fracIdx)));
  const t = fracIdx - i;
  const a = TRAIL[i];
  const b = TRAIL[i + 1];
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

/** Cumulative trail distance (km) at a fractional index. */
export function kmAt(fracIdx: number): number {
  const i = Math.max(0, Math.min(TRAIL.length - 2, Math.floor(fracIdx)));
  const t = fracIdx - i;
  return TRAIL[i].cumDistKm + (TRAIL[i + 1].cumDistKm - TRAIL[i].cumDistKm) * t;
}

/** Polyline coordinates for the trail slice [fromIdx, toIdx] as [lon,lat][]. */
export function trailSlice(fromIdx: number, toIdx: number): [number, number][] {
  const a = Math.min(fromIdx, toIdx);
  const b = Math.max(fromIdx, toIdx);
  const pts: [number, number][] = [];
  const pa = positionAt(a);
  const pb = positionAt(b);
  pts.push([pa.lon, pa.lat]);
  for (let i = Math.ceil(a); i <= Math.floor(b); i++) pts.push([TRAIL[i].lon, TRAIL[i].lat]);
  pts.push([pb.lon, pb.lat]);
  return pts;
}

/** Ascent and descent walking from fromIdx to toIdx, in that direction (elevation already smoothed). */
export function climbBetween(fromIdx: number, toIdx: number): { gainM: number; lossM: number } {
  const lo = Math.min(fromIdx, toIdx);
  const hi = Math.max(fromIdx, toIdx);
  let up = 0;
  let down = 0;
  for (let i = Math.max(1, Math.ceil(lo)); i <= Math.floor(hi); i++) {
    const d = TRAIL[i].ele - TRAIL[i - 1].ele;
    if (d > 0) up += d;
    else down -= d;
  }
  return fromIdx <= toIdx ? { gainM: up, lossM: down } : { gainM: down, lossM: up };
}

/** Interpolated elevation (m) at a fractional trail index. */
export function eleAt(fracIdx: number): number {
  const i = Math.max(0, Math.min(TRAIL.length - 2, Math.floor(fracIdx)));
  const t = fracIdx - i;
  return TRAIL[i].ele + (TRAIL[i + 1].ele - TRAIL[i].ele) * t;
}

/** Elevation profile walking fromIdx → toIdx: { km: distance from the day's start, ele, idx } points. */
export function profileBetween(
  fromIdx: number,
  toIdx: number,
): { km: number; ele: number; idx: number }[] {
  const km0 = kmAt(fromIdx);
  const mid: { km: number; ele: number; idx: number }[] = [];
  for (let i = Math.ceil(Math.min(fromIdx, toIdx)); i <= Math.floor(Math.max(fromIdx, toIdx)); i++)
    mid.push({ km: Math.abs(kmAt(i) - km0), ele: TRAIL[i].ele, idx: i });
  if (fromIdx > toIdx) mid.reverse();
  return [
    { km: 0, ele: eleAt(fromIdx), idx: fromIdx },
    ...mid,
    { km: Math.abs(kmAt(toIdx) - km0), ele: eleAt(toIdx), idx: toIdx },
  ];
}



/** Nearest candidate stop to a trail position, within maxKm along-trail. */
export function snapCandidate(fracIdx: number, maxKm = 4): Poi | null {
  const km = kmAt(fracIdx);
  let best: Poi | null = null;
  let bestD = maxKm;
  for (const c of CANDIDATE_STOPS) {
    const d = Math.abs(kmAt(c.trailIdx) - km);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/** Like snapCandidate but prefers towns — a stop is "where you sleep", the hotel is chosen separately. */
export function snapCandidatePreferTown(fracIdx: number, maxKm = 4): Poi | null {
  const km = kmAt(fracIdx);
  let bestTown: Poi | null = null;
  let bestTownD = maxKm;
  let bestAny: Poi | null = null;
  let bestAnyD = maxKm;
  for (const c of CANDIDATE_STOPS) {
    const d = Math.abs(kmAt(c.trailIdx) - km);
    if (d < bestAnyD) {
      bestAnyD = d;
      bestAny = c;
    }
    if (c.kind === 'town' && d < bestTownD) {
      bestTownD = d;
      bestTown = c;
    }
  }
  return bestTown ?? bestAny;
}

/** Food POIs within maxM of the trail, in the middle 50% of a segment. */
export function lunchPois(fromIdx: number, toIdx: number, maxM = 805): Poi[] {
  const lo = Math.min(fromIdx, toIdx);
  const hi = Math.max(fromIdx, toIdx);
  const span = hi - lo;
  const a = lo + span * 0.25;
  const b = hi - span * 0.25;
  return POIS.filter(p => p.kind === 'food' && p.distToTrailM <= maxM && p.trailIdx >= a && p.trailIdx <= b);
}

/** Accommodation POIs within maxM of the trail and within 3km along-trail of a position. */
export function accommodationNear(fracIdx: number, maxM = 2000): Poi[] {
  const km = kmAt(fracIdx);
  return POIS.filter(
    p =>
      p.kind === 'accommodation' &&
      p.distToTrailM <= maxM &&
      Math.abs(kmAt(p.trailIdx) - km) < 3,
  );
}

/** Distilleries across a segment's whole span (incl. near the endpoint towns). */
export function distilleryPois(fromIdx: number, toIdx: number, maxM = 5000): Poi[] {
  const lo = Math.min(fromIdx, toIdx);
  const hi = Math.max(fromIdx, toIdx);
  return POIS.filter(
    p => p.kind === 'distillery' && p.distToTrailM <= maxM && p.trailIdx >= lo && p.trailIdx <= hi,
  );
}

/** Distilleries near a single trail position — for rest-day side trips. */
export function distilleriesNear(fracIdx: number, maxM = 5000, alongKm = 7): Poi[] {
  const km = kmAt(fracIdx);
  return POIS.filter(
    p =>
      p.kind === 'distillery' &&
      p.distToTrailM <= maxM &&
      Math.abs(kmAt(p.trailIdx) - km) <= alongKm,
  );
}

export function findCandidateByName(name: string): Poi | undefined {
  const exact = CANDIDATE_STOPS.find(p => p.name === name);
  return exact ?? CANDIDATE_STOPS.find(p => p.name?.toLowerCase().startsWith(name.toLowerCase()));
}

export const fmtKm = (km: number, imperial: boolean) =>
  imperial ? `${(km * 0.621371).toFixed(1)} mi` : `${km.toFixed(1)} km`;
export const fmtM = (m: number, imperial: boolean) =>
  imperial ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;

/** Short distances (e.g. "off-trail"): feet under 0.1mi, else miles / metres, else km. */
export const fmtDistM = (m: number, imperial: boolean) => {
  if (imperial) {
    const mi = m / 1609.34;
    return mi < 0.1 ? `${Math.round(m * 3.28084)} ft` : `${mi.toFixed(1)} mi`;
  }
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
};
