import { create } from 'zustand';
import {
  activePlan,
  activeTrek,
  findCandidateByName,
  kmAt,
  LODGING_SNAP_KM,
  lunchPois,
  POIS,
  poiLayer,
  setActiveTrek,
  snapCandidatePreferTown,
  TRAIL,
  type Poi,
  type PoiLayer,
  type Stop,
} from './lib/trail';
import { b64encode, LS_TREK, startupRequest } from './lib/share';
import { pathSegments, segmentAt } from './lib/network';
import { isReversible, isTrekLoaded, loadTrekData, routeEnds, TREKS, type TrekId } from './lib/treks';

/** A visit/note added to a specific day — a POI reference or free text. */
export interface Extra {
  poiId?: string;
  text?: string;
}

interface PlannerState {
  trek: TrekId; // which trail the itinerary is for
  route: string; // which of the trek's routes is walked
  variants: string[]; // chosen variant ids (config-listed only)
  stops: Stop[]; // in walking order (trailIdx, descending when reversed); first/last are the trip endpoints
  restAt: Record<string, number>; // stop id -> rest days (extra nights) on arrival
  skipped: Set<string>; // segment keys done by cab
  extras: Record<string, Extra[]>; // day key ("idA>idB" or "rest:{id}") -> visits/notes
  lunch: Record<string, string>; // segment key -> chosen lunch POI id
  reversed: boolean; // hiking direction: false = Buckie → Newtonmore
  imperial: boolean;
  selected: string | null; // selected day: segment key "idA>idB" or "rest:{stopId}"
  focusSeg: { key: string; seq: number } | null; // table -> map fly-to request
  focusStop: { id: string; seq: number } | null; // zoom to a stop
  // map layers; otherLodging is lodging outside a trek's primaryLodging (e.g. hotels on the Camino)
  showPois: Record<PoiLayer, boolean>;
  hoverPois: string[] | null; // poi ids to highlight on the map (e.g. lunch hover)
  hoverTrail: number | null; // trail index hovered in a day's elevation chart
  pendingTrek: TrekId | null; // a trek the user picked whose data is still downloading
  trekError: TrekId | null; // a trek the user picked whose data failed to download
  setTrek: (id: TrekId) => Promise<void>;
  setRoute: (id: string) => void;
  toggleVariant: (id: string) => void;
  selectDay: (key: string) => void;
  focusSegment: (key: string) => void;
  openStop: (id: string) => void;
  setLodging: (stopId: string, poiId: string | null) => void;
  setLunch: (segKey: string, poiId: string | null) => void;
  addStop: (fracIdx: number, poi?: Poi) => void;
  removeStop: (id: string) => void;
  setRestDays: (stopId: string, days: number) => void;
  addExtra: (key: string, extra: Extra) => void;
  removeExtra: (key: string, idx: number) => void;
  toggleSkip: (key: string) => void;
  toggleDirection: () => void;
  togglePoi: (layer: PoiLayer) => void;
  toggleUnits: () => void;
  setImperial: (v: boolean) => void;
  setHoverPois: (ids: string[] | null) => void;
  setHoverTrail: (idx: number | null) => void;
  reset: () => void;
}

const stopId = (trailIdx: number) => `s${Math.round(trailIdx)}`;

/** Stop for a clicked POI (e.g. "Add as overnight stop" on a hotel). */
function makeStopFromPoi(poi: Poi): Stop {
  return {
    id: stopId(poi.trailIdx),
    trailIdx: poi.trailIdx,
    name: poi.name ?? 'Stop',
    kind: poi.kind === 'town' ? 'town' : 'accommodation',
    lodgingId: poi.kind === 'accommodation' ? poi.id : undefined,
  };
}

/** Snap a dropped pin to the nearest town/accommodation; fall back to a custom trail point. */
function makeStop(fracIdx: number, imperial = false): Stop {
  const c = snapCandidatePreferTown(fracIdx);
  if (c) return makeStopFromPoi(c);
  const km = kmAt(fracIdx);
  return {
    id: stopId(fracIdx),
    trailIdx: fracIdx,
    name: imperial ? `Trail mi ${(km * 0.621371).toFixed(1)}` : `Trail km ${km.toFixed(1)}`,
    kind: 'custom',
    warn: 'no-accommodation',
  };
}

function defaultStops(): Stop[] {
  const names = routeEnds(activeTrek(), activePlan().route).defaultStops;
  const stops = names
    .map(n => findCandidateByName(n))
    .filter((c): c is NonNullable<typeof c> => !!c)
    .map(c => ({
      id: stopId(c.trailIdx),
      trailIdx: c.trailIdx,
      name: c.name!,
      kind: 'town' as const,
    }));
  if (stops.length < 2) return [makeStop(0), makeStop(TRAIL.length - 1)];
  return stops;
}

// ---- URL hash + localStorage persistence ----

interface Persisted {
  t?: TrekId; // trek this itinerary belongs to (absent = speyside, pre-multi-trek links)
  rt?: string; // route (absent = the trek's first route)
  v?: string[]; // chosen variants (absent = none)
  s: [number, string, string, string?][];
  r: Record<string, number> | string[]; // v2: id -> rest days; v1 tolerated (array of ids)
  k: string[];
  e: Record<string, Extra[]>;
  l?: Record<string, string>;
  d: 0 | 1;
  u: 0 | 1;
}
// one saved plan per trek and route; a trek's first route keeps the original key
const lsKey = (trek: TrekId, route?: string) =>
  !route || route === TREKS[trek].routes[0].id ? `${trek}-itinerary-v1` : `${trek}:${route}-itinerary-v1`;
const lsRouteKey = (trek: TrekId) => `inn-to-inn-route:${trek}`; // last-walked route of a trek

const trailOrder = (reversed: boolean) => (a: Stop, b: Stop) =>
  reversed ? b.trailIdx - a.trailIdx : a.trailIdx - b.trailIdx;

/** Re-key lunch picks onto the adjacent segment that still offers the POI; drop picks with none. */
function reconcileLunch(stops: Stop[], lunch: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(lunch).flatMap(([, poiId]) => {
      const i = stops.findIndex(
        (st, j) =>
          j < stops.length - 1 &&
          lunchPois(st.trailIdx, stops[j + 1].trailIdx).some(p => p.id === poiId),
      );
      return i >= 0 ? [[`${stops[i].id}>${stops[i + 1].id}`, poiId]] : [];
    }),
  );
}

function serialize(s: PlannerState): Persisted {
  return {
    t: s.trek,
    // omitted for a trek's default plan so pre-variant links stay unchanged
    ...(s.route !== TREKS[s.trek].routes[0].id ? { rt: s.route } : {}),
    ...(s.variants.length ? { v: s.variants } : {}),
    s: s.stops.map(st => [+st.trailIdx.toFixed(1), st.name, st.kind, st.lodgingId]),
    r: s.restAt,
    k: [...s.skipped],
    e: s.extras,
    l: s.lunch,
    d: s.reversed ? 1 : 0,
    u: s.imperial ? 1 : 0,
  };
}

type RouteState = Pick<
  PlannerState,
  'route' | 'variants' | 'stops' | 'restAt' | 'skipped' | 'extras' | 'lunch' | 'reversed' | 'imperial'
>;

function readLsBlob(trek: TrekId, route?: string): Persisted | null {
  try {
    const ls = localStorage.getItem(lsKey(trek, route));
    return ls ? (JSON.parse(ls) as Persisted) : null;
  } catch {
    return null;
  }
}

/**
 * Activate the blob's route and variants on `trek` (or `route`, for a blob-less
 * default), then decode the planner fields, or defaults for that route.
 */
function stateFromBlob(trek: TrekId, blob: Persisted | null, route?: string): RouteState {
  setActiveTrek(trek, blob?.rt ?? route, Array.isArray(blob?.v) ? blob.v : []);
  const plan = { route: activePlan().route, variants: activePlan().variants };
  const reversible = isReversible(TREKS[trek]);
  // a plan saved before the trail data was regenerated can point past the trail's
  // end: clamp its stops onto the current trail, merging any that then coincide,
  // and move their saved day choices to the new stop ids
  const last = TRAIL.length - 1;
  const idMap = new Map<string, string>();
  const stops: Stop[] = [];
  for (const [idx, name, kind, lodgingId] of Array.isArray(blob?.s) ? blob.s : []) {
    if (!Number.isFinite(idx)) continue;
    const trailIdx = Math.min(Math.max(idx, 0), last);
    const id = stopId(trailIdx);
    idMap.set(stopId(idx), id);
    if (!stops.some(st => st.id === id))
      stops.push({ id, trailIdx, name, kind: kind as Stop['kind'], lodgingId: lodgingId || undefined });
  }
  stops.sort(trailOrder(reversible && blob?.d === 1));
  if (blob && stops.length >= 2) {
    const { mapKey, remap } = dayKeyRemapper(idMap);
    const restAt: Record<string, number> = Array.isArray(blob.r)
      ? Object.fromEntries(blob.r.map(id => [id, 1]))
      : Object.fromEntries(
          Object.entries(blob.r ?? {}).filter(([, v]) => Number.isFinite(v) && v >= 0),
        );
    return {
      ...plan,
      stops,
      restAt: remap(restAt),
      skipped: new Set((blob.k ?? []).map(mapKey).filter((k): k is string => !!k)),
      extras: remap(blob.e ?? {}),
      lunch: remap(blob.l ?? {}),
      reversed: reversible && blob.d === 1,
      imperial: blob.u === 1,
    };
  }
  return {
    ...plan,
    stops: defaultStops(),
    restAt: {},
    skipped: new Set(),
    extras: {},
    lunch: {},
    reversed: false,
    imperial: activeTrek().units === 'imperial',
  };
}

function lastRoute(trek: TrekId): string | undefined {
  try {
    return localStorage.getItem(lsRouteKey(trek)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Plan for a trek's route (default: the last walked): its saved blob, else default stops. */
function loadTrekState(trek: TrekId, route = lastRoute(trek)): RouteState {
  return stateFromBlob(trek, readLsBlob(trek, route), route);
}

const withIdx = (idx: number) => ({ id: stopId(idx), trailIdx: +idx.toFixed(1) });

/** Segments the trek's route walks with the given variants. */
const pathSegmentsFor = (s: PlannerState, variants: string[]) =>
  pathSegments(activeTrek().network, s.route, variants);

/** Path index at a distance along the active trail. */
function idxAtKm(km: number): number {
  let lo = 0;
  let hi = TRAIL.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (TRAIL[mid].cumDistKm <= km) lo = mid;
    else hi = mid;
  }
  const span = TRAIL[hi].cumDistKm - TRAIL[lo].cumDistKm;
  return span > 0 ? lo + Math.min(1, Math.max(0, (km - TRAIL[lo].cumDistKm) / span)) : lo;
}

/** Path-index range [from, to] covered by segments path[i0..i1] of the active trail. */
function runRange(path: string[], i0: number, i1: number): [number, number] {
  const { offsets } = activePlan().path;
  const last = path[i1];
  return [offsets[path[i0]], offsets[last] + activeTrek().network.segments[last].length - 1];
}

/** Planner state after moving the active plan to new variants, keeping stops where they were. */
/**
 * Moves day-keyed state onto renamed stops: stop ids, "a>b" segment keys, and
 * "rest:a[:n]" keys. Keys whose stops are gone, or whose two ends merged, drop.
 */
function dayKeyRemapper(idMap: Map<string, string>) {
  const mapKey = (k: string): string | null => {
    if (k.startsWith('rest:')) {
      const [id, ...rest] = k.slice(5).split(':');
      const to = idMap.get(id);
      return to ? ['rest:' + to, ...rest].join(':') : null;
    }
    const ids = k.split('>').map(id => idMap.get(id));
    return ids.every(Boolean) && ids[0] !== ids[1] ? ids.join('>') : null;
  };
  const remap = <T,>(o: Record<string, T>) =>
    Object.fromEntries(
      Object.entries(o).flatMap(([k, v]) => {
        const to = mapKey(k);
        return to ? [[to, v]] : [];
      }),
    );
  return { mapKey, remap };
}

function withVariants(s: PlannerState, variants: string[]): Partial<PlannerState> {
  const net = activeTrek().network;
  const oldPath = activePlan().path.segments;
  const newPath = pathSegmentsFor(s, variants);
  // a stop on segments the new path drops keeps its share of the distance along
  // the stretch that replaces them, e.g. 40% of the way along a high route
  const before = s.stops.map(st => {
    const pos = segmentAt(net, activePlan().path, st.trailIdx);
    if (newPath.includes(pos.seg)) return { st, pos };
    let i0 = oldPath.indexOf(pos.seg);
    let i1 = i0;
    while (i0 > 0 && !newPath.includes(oldPath[i0 - 1])) i0--;
    while (i1 < oldPath.length - 1 && !newPath.includes(oldPath[i1 + 1])) i1++;
    const [a, b] = runRange(oldPath, i0, i1);
    const frac = (kmAt(st.trailIdx) - kmAt(a)) / Math.max(1e-9, kmAt(b) - kmAt(a));
    return { st, pos, frac, prev: oldPath[i0 - 1], next: oldPath[i1 + 1] };
  });
  setActiveTrek(s.trek, s.route, variants);
  const { offsets, segments: path } = activePlan().path;
  const idMap = new Map<string, string>();
  const stops: Stop[] = [];
  for (const { st, pos, frac, prev, next: after } of before) {
    let next: Stop;
    if (frac === undefined) {
      // on a segment both paths share: same place, new index
      const idx = +(offsets[pos.seg] + pos.segIdx).toFixed(1);
      next = { ...st, id: stopId(idx), trailIdx: idx };
    } else {
      // the new stretch runs between the same shared segments
      const j0 = prev ? path.indexOf(prev) + 1 : 0;
      const j1 = after ? path.indexOf(after) - 1 : path.length - 1;
      const [a, b] = runRange(path, j0, j1);
      const km = kmAt(a) + frac * (kmAt(b) - kmAt(a));
      if (frac <= 0 || frac >= 1) next = { ...st, ...withIdx(frac <= 0 ? a : b) };
      else {
        // a fresh stop on the new stretch keeps the walker's hotel if it is still close by
        const moved = makeStop(idxAtKm(km), s.imperial);
        next = st.lodgingId ? { ...moved, lodgingId: st.lodgingId } : moved;
      }
    }
    const lodge = next.lodgingId ? POIS.find(p => p.id === next.lodgingId) : undefined;
    if (next.lodgingId && (!lodge || Math.abs(kmAt(lodge.trailIdx) - kmAt(next.trailIdx)) > LODGING_SNAP_KM))
      next = { ...next, lodgingId: undefined };
    if (!stops.some(x => x.id === next.id)) stops.push(next); // two stops that land together merge
    idMap.set(st.id, next.id);
  }
  stops.sort(trailOrder(s.reversed));
  const { mapKey, remap } = dayKeyRemapper(idMap);
  return {
    variants: activePlan().variants,
    stops,
    restAt: remap(s.restAt),
    skipped: new Set([...s.skipped].map(mapKey).filter((k): k is string => !!k)),
    extras: remap(s.extras),
    lunch: reconcileLunch(stops, remap(s.lunch)),
    selected: null,
    focusSeg: null,
    focusStop: null,
  };
}

// the startup trek's data must already be loaded (main.tsx awaits it)
function loadInitial(): RouteState & { trek: TrekId } {
  const { trek, hash } = startupRequest();
  if (hash) return { trek, ...stateFromBlob(trek, hash as Persisted) };
  const route = lastRoute(trek);
  return { trek, ...stateFromBlob(trek, readLsBlob(trek, route), route) };
}

const initial = loadInitial();

export const usePlanner = create<PlannerState>((set, get) => ({
  ...initial,
  selected: null,
  focusSeg: null,
  focusStop: null,
  showPois: { accommodation: true, otherLodging: false, food: true, town: false, distillery: false },
  hoverPois: null,
  hoverTrail: null,
  pendingTrek: null,
  trekError: null,

  // switch treks: fetch the new trek's data (instant once cached), flush the
  // outgoing plan to its own key, then load the new trek's plan
  setTrek: id => {
    if (!(id in TREKS)) return Promise.resolve();
    // the latest pick wins, even a pick of the trek already open: it cancels a
    // pick still downloading
    const pending = id === get().trek || isTrekLoaded(id) ? null : id;
    set({ pendingTrek: pending, trekError: null });
    if (id === get().trek) return Promise.resolve();
    const switchTo = () => {
      if (get().pendingTrek !== pending) return; // a later pick won while this one loaded
      const s = get();
      try {
        localStorage.setItem(lsKey(s.trek, s.route), JSON.stringify(serialize(s)));
      } catch {
        /* private mode etc. */
      }
      set({
        trek: id,
        // units come with the plan: its saved choice, else the trek's default
        ...loadTrekState(id),
        pendingTrek: null,
        selected: null,
        focusSeg: null,
        focusStop: null,
      });
      persist(get()); // flush now — a fast reload must not see the old trek in the hash
    };
    if (!pending) {
      switchTo();
      return Promise.resolve();
    }
    return loadTrekData(id).then(switchTo, () => {
      if (get().pendingTrek !== id) return; // the user has moved on; nothing to report
      set({ pendingTrek: null, trekError: id }); // the current plan stays open; App offers a retry
    });
  },

  // switch routes within the trek: flush this route's plan, load the other's
  setRoute: id => {
    const s = get();
    if (id === s.route || !TREKS[s.trek].routes.some(r => r.id === id)) return;
    try {
      localStorage.setItem(lsKey(s.trek, s.route), JSON.stringify(serialize(s)));
    } catch {
      /* private mode etc. */
    }
    set({ ...loadTrekState(s.trek, id), imperial: s.imperial, selected: null, focusSeg: null, focusStop: null });
    persist(get());
  },

  toggleVariant: id => {
    const s = get();
    const net = activeTrek().network;
    const replaces = (v: string) => net.variants.find(x => x.id === v)?.replaces ?? [];
    const mine = replaces(id);
    // choosing a variant turns off any active one over the same stretch: only one can be walked
    const next = s.variants.includes(id)
      ? s.variants.filter(v => v !== id)
      : [...s.variants.filter(v => !replaces(v).some(seg => mine.includes(seg))), id];
    set(withVariants(s, next));
  },

  // selecting a day card: highlight on the map and fly to the segment
  selectDay: key =>
    set(s => ({
      selected: key,
      focusSeg: { key, seq: (s.focusSeg?.seq ?? 0) + 1 },
    })),

  focusSegment: key => set(s => ({ focusSeg: { key, seq: (s.focusSeg?.seq ?? 0) + 1 } })),
  // zooming to a stop is for choosing where to sleep, so make sure lodging is on the map
  // (and the chosen lodging's own layer, e.g. a hotel under "Other lodging" on the Camino)
  openStop: id =>
    set(s => {
      const lodgingId = s.stops.find(st => st.id === id)?.lodgingId;
      const chosen = lodgingId ? POIS.find(p => p.id === lodgingId) : undefined;
      const layer = chosen ? poiLayer(chosen) : 'accommodation';
      return {
        focusStop: { id, seq: (s.focusStop?.seq ?? 0) + 1 },
        showPois: { ...s.showPois, accommodation: true, [layer]: true },
      };
    }),

  setLodging: (stopId, poiId) =>
    set(s => ({
      stops: s.stops.map(st =>
        st.id === stopId ? { ...st, lodgingId: poiId ?? undefined } : st,
      ),
    })),

  setLunch: (segKey, poiId) =>
    set(s => {
      const lunch = { ...s.lunch };
      if (poiId) lunch[segKey] = poiId;
      else delete lunch[segKey];
      return { lunch };
    }),

  addStop: (fracIdx, poi) => {
    const stop = poi ? makeStopFromPoi(poi) : makeStop(fracIdx, get().imperial);
    set(s => {
      if (s.stops.some(x => x.id === stop.id)) return s;
      const stops = [...s.stops, stop].sort(trailOrder(s.reversed));
      return { stops, lunch: reconcileLunch(stops, s.lunch) };
    });
  },

  removeStop: id => {
    set(s => {
      const stops = s.stops.filter(x => x.id !== id);
      if (stops.length < 2) return s;
      const ids = new Set(stops.map(x => x.id));
      const keyAlive = (key: string) =>
        key.startsWith('rest:')
          ? ids.has(key.slice(5).split(':')[0])
          : key.split('>').every(x => ids.has(x));
      return {
        stops,
        selected: s.selected !== null && !keyAlive(s.selected) ? null : s.selected,
        restAt: Object.fromEntries(Object.entries(s.restAt).filter(([k]) => ids.has(k))),
        skipped: new Set([...s.skipped].filter(keyAlive)),
        extras: Object.fromEntries(Object.entries(s.extras).filter(([k]) => keyAlive(k))),
        lunch: reconcileLunch(stops, s.lunch),
      };
    });
  },

  setRestDays: (stopId, days) =>
    set(s => {
      const restAt = { ...s.restAt };
      if (days <= 0) delete restAt[stopId];
      else restAt[stopId] = days;
      return { restAt };
    }),

  addExtra: (key, extra) =>
    set(s => ({ extras: { ...s.extras, [key]: [...(s.extras[key] ?? []), extra] } })),

  removeExtra: (key, idx) =>
    set(s => {
      const list = (s.extras[key] ?? []).filter((_, i) => i !== idx);
      const extras = { ...s.extras };
      if (list.length) extras[key] = list;
      else delete extras[key];
      return { extras };
    }),

  toggleSkip: key =>
    set(s => {
      const skipped = new Set(s.skipped);
      if (skipped.has(key)) skipped.delete(key);
      else skipped.add(key);
      return { skipped };
    }),

  togglePoi: layer => set(s => ({ showPois: { ...s.showPois, [layer]: !s.showPois[layer] } })),
  toggleUnits: () => set(s => ({ imperial: !s.imperial })),
  setImperial: v => set(s => (s.imperial === v ? s : { imperial: v })),
  setHoverPois: ids => set({ hoverPois: ids }),
  setHoverTrail: idx => set({ hoverTrail: idx }),

  // reverse the whole trip: stops reorder, seg-keyed state gets key-flipped
  toggleDirection: () =>
    set(s => {
      if (!isReversible(TREKS[s.trek])) return s;
      const flip = (k: string) =>
        k.startsWith('rest:') ? k : k.split('>').reverse().join('>');
      return {
        reversed: !s.reversed,
        stops: [...s.stops].reverse(),
        selected: s.selected ? flip(s.selected) : null,
        skipped: new Set([...s.skipped].map(flip)),
        extras: Object.fromEntries(
          Object.entries(s.extras).map(([k, v]) => [flip(k), v]),
        ),
        lunch: Object.fromEntries(Object.entries(s.lunch).map(([k, v]) => [flip(k), v])),
      };
    }),

  reset: () =>
    set({
      stops: defaultStops(),
      restAt: {},
      skipped: new Set(),
      extras: {},
      lunch: {},
      reversed: false,
      selected: null,
    }),
}));

function persist(s: PlannerState) {
  const blob = serialize(s);
  try {
    localStorage.setItem(lsKey(s.trek, s.route), JSON.stringify(blob));
    localStorage.setItem(lsRouteKey(s.trek), s.route);
    localStorage.setItem(LS_TREK, s.trek);
    history.replaceState(null, '', `#i=${b64encode(blob)}`);
  } catch {
    /* private mode etc. */
  }
}

// persist on every change (debounced)
let t: ReturnType<typeof setTimeout>;
usePlanner.subscribe(s => {
  clearTimeout(t);
  t = setTimeout(() => persist(s), 250);
});
