import type { Poi, TrailPoint } from './trail';

// A trek's trail network (scripts/fetch-trail.mjs writes network.json): routes
// and variants are paths through shared segments, and adjacent segments share
// their junction point. The app walks one path at a time, flattened into a
// single polyline, so the rest of the trail math works on one array.

export interface Network {
  segments: Record<string, TrailPoint[]>; // cumDistKm restarts at 0 on each segment
  routes: { id: string; name: string; path: string[] }[];
  variants: Variant[];
}

export interface Variant {
  id: string;
  name: string;
  route: string; // the route whose main line it leaves and rejoins
  replaces: string[]; // consecutive segments of that main line it swaps out
  path: string[];
}

/** Where a POI sits relative to one segment. */
export interface SegmentPosition {
  seg: string;
  segIdx: number; // fractional index on the segment
  distToTrailM: number;
}

/**
 * A POI as stored: positioned on its nearest segment, plus `alt` positions on
 * other segments it is also near (at a junction, or near a variant), so it
 * still shows on a path that skips its nearest segment.
 */
export type NetworkPoi = Omit<Poi, 'trailIdx'> & SegmentPosition & { alt?: SegmentPosition[] };

/** The flattened path: the polyline plus where each of its segments starts in it. */
export interface ResolvedPath {
  segments: string[];
  trail: TrailPoint[];
  offsets: Record<string, number>; // segment id -> index of its first point in trail
}

const startsAt = (path: string[], run: string[], i: number) => run.every((s, k) => path[i + k] === s);

/** Segment ids walked on `route` with the chosen variants swapped in. */
export function pathSegments(net: Network, routeId: string, variantIds: string[]): string[] {
  const route = net.routes.find(r => r.id === routeId) ?? net.routes[0];
  let path = [...route.path];
  for (const v of net.variants) {
    if (!variantIds.includes(v.id)) continue;
    const i = path.findIndex((_, j) => startsAt(path, v.replaces, j));
    if (i < 0) continue; // not on this route, or overlaps a variant already applied
    path = [...path.slice(0, i), ...v.path, ...path.slice(i + v.replaces.length)];
  }
  return path;
}

/** Variants offered on a route: those whose replaced segments lie on its main line. */
export function routeVariants(net: Network, routeId: string, allowed: string[]): Variant[] {
  const route = net.routes.find(r => r.id === routeId) ?? net.routes[0];
  return net.variants.filter(
    v => allowed.includes(v.id) && route.path.some((_, j) => startsAt(route.path, v.replaces, j)),
  );
}

/** Concatenate segments into one polyline with a running cumDistKm. */
export function resolvePath(net: Network, segments: string[]): ResolvedPath {
  const trail: TrailPoint[] = [];
  const offsets: Record<string, number> = {};
  for (const id of segments) {
    const pts = net.segments[id];
    const join = trail.length > 0; // the first point repeats the previous segment's last
    const base = join ? trail[trail.length - 1].cumDistKm : 0;
    offsets[id] = join ? trail.length - 1 : 0;
    for (let j = join ? 1 : 0; j < pts.length; j++)
      trail.push({ ...pts[j], cumDistKm: +(base + pts[j].cumDistKm).toFixed(3) });
  }
  return { segments, trail, offsets };
}

/** POIs near the path, placed at their closest position on it; POIs near no walked segment are left out. */
export function poisOnPath(pois: NetworkPoi[], path: ResolvedPath): Poi[] {
  return pois.flatMap(({ seg, segIdx, distToTrailM, alt, detour, ...p }) => {
    const on = [{ seg, segIdx, distToTrailM }, ...(alt ?? [])]
      .filter(x => x.seg in path.offsets)
      .sort((a, b) => a.distToTrailM - b.distToTrailM)[0];
    if (!on) return [];
    const placed = { ...p, distToTrailM: on.distToTrailM, trailIdx: +(path.offsets[on.seg] + on.segIdx).toFixed(1) };
    // the walked detour was routed from the POI's nearest segment; it doesn't apply from another one
    return [detour && on.seg === seg ? { ...placed, detour } : placed];
  });
}

/** Segment position of a path index, for carrying stops across a variant switch. */
export function segmentAt(net: Network, path: ResolvedPath, trailIdx: number): { seg: string; segIdx: number } {
  for (let k = path.segments.length - 1; k >= 0; k--) {
    const seg = path.segments[k];
    if (trailIdx >= path.offsets[seg]) {
      const len = net.segments[seg].length - 1;
      return { seg, segIdx: Math.min(len, trailIdx - path.offsets[seg]) };
    }
  }
  return { seg: path.segments[0], segIdx: 0 };
}

/** Extra distance a variant adds over the main-line segments it replaces (negative = shorter). */
export function variantDeltaKm(net: Network, v: Variant): number {
  const len = (ids: string[]) => ids.reduce((s, id) => s + net.segments[id].at(-1)!.cumDistKm, 0);
  return len(v.path) - len(v.replaces);
}
