import { describe, expect, it } from 'vitest';
import {
  pathSegments,
  poisOnPath,
  resolvePath,
  routeVariants,
  segmentAt,
  variantDeltaKm,
  type Network,
  type NetworkPoi,
} from './network';

// km-spaced points along a parallel; `from` is the first km mark
const seg = (from: number, n: number, lat = 0) =>
  Array.from({ length: n }, (_, i) => ({ lat, lon: (from + i) / 100, ele: from + i, cumDistKm: i }));

// main line a (0..2) -> b (2..5) -> c (5..7); variant "high" replaces b with a
// longer 5 km detour; route "spur" starts elsewhere and continues onto c
const net: Network = {
  segments: {
    a: seg(0, 3),
    b: seg(2, 4),
    c: seg(5, 3),
    high: [...seg(2, 6, 0.01).slice(0, 5), { lat: 0, lon: 0.05, ele: 5, cumDistKm: 5 }],
    spur: [{ lat: 0.02, lon: 0.04, ele: 0, cumDistKm: 0 }, { lat: 0, lon: 0.05, ele: 5, cumDistKm: 1 }],
  },
  routes: [
    { id: 'main', name: 'Main', path: ['a', 'b', 'c'] },
    { id: 'spur', name: 'Spur', path: ['spur', 'c'] },
  ],
  variants: [{ id: 'high', name: 'High', route: 'main', replaces: ['b'], path: ['high'] }],
};

const poi = (id: string, s: string, segIdx: number): NetworkPoi => ({
  id,
  name: id,
  kind: 'food',
  subtype: 'cafe',
  lat: 0,
  lon: 0,
  seg: s,
  segIdx,
  distToTrailM: 10,
});

describe('pathSegments', () => {
  it('swaps a chosen variant in for the segments it replaces', () => {
    expect(pathSegments(net, 'main', [])).toEqual(['a', 'b', 'c']);
    expect(pathSegments(net, 'main', ['high'])).toEqual(['a', 'high', 'c']);
  });

  it('ignores variants whose segments are not on the route', () => {
    expect(pathSegments(net, 'spur', ['high'])).toEqual(['spur', 'c']);
    expect(routeVariants(net, 'spur', ['high'])).toEqual([]);
    expect(routeVariants(net, 'main', ['high']).map(v => v.id)).toEqual(['high']);
    expect(routeVariants(net, 'main', [])).toEqual([]); // not listed in config
  });
});

describe('resolvePath', () => {
  it('drops each repeated junction point and keeps distance running', () => {
    const path = resolvePath(net, ['a', 'b', 'c']);
    // 3 + 4 + 3 points, two shared junctions
    expect(path.trail).toHaveLength(8);
    expect(path.trail.map(p => p.cumDistKm)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(path.offsets).toEqual({ a: 0, b: 2, c: 5 });
  });

  it('places POIs by their segment and leaves out those off the path', () => {
    const pois = [poi('x', 'b', 1.5), poi('y', 'high', 2), poi('z', 'c', 2)];
    const main = poisOnPath(pois, resolvePath(net, ['a', 'b', 'c']));
    expect(main.map(p => [p.id, p.trailIdx])).toEqual([
      ['x', 3.5],
      ['z', 7],
    ]);
    const high = poisOnPath(pois, resolvePath(net, ['a', 'high', 'c']));
    // the high segment has 6 points, so c starts at 2 + 5 = 7
    expect(high.map(p => [p.id, p.trailIdx])).toEqual([
      ['y', 4],
      ['z', 9],
    ]);
  });
});

describe('poisOnPath with positions on several segments', () => {
  it('uses the closest position on a walked segment', () => {
    // nearest to the high route, but also 400 m from main-line segment b
    const near = { ...poi('w', 'high', 1), distToTrailM: 100, alt: [{ seg: 'b', segIdx: 1, distToTrailM: 400 }] };
    const [onMain] = poisOnPath([near], resolvePath(net, ['a', 'b', 'c']));
    expect([onMain.trailIdx, onMain.distToTrailM]).toEqual([3, 400]);
    const [onHigh] = poisOnPath([near], resolvePath(net, ['a', 'high', 'c']));
    expect([onHigh.trailIdx, onHigh.distToTrailM]).toEqual([3, 100]);
  });

  it('keeps a walked detour only when the POI is placed on the segment it was routed from', () => {
    const detour = { distM: 2600, coords: [[0.03, 0.01] as [number, number], [0.03, 0.02] as [number, number]] };
    const inn = { ...poi('inn', 'high', 1), distToTrailM: 2100, detour, alt: [{ seg: 'b', segIdx: 1, distToTrailM: 2400 }] };
    expect(poisOnPath([inn], resolvePath(net, ['a', 'high', 'c']))[0].detour).toEqual(detour);
    expect(poisOnPath([inn], resolvePath(net, ['a', 'b', 'c']))[0]).not.toHaveProperty('detour');
  });
});

describe('segmentAt', () => {
  it('maps a path index back to its segment position', () => {
    const path = resolvePath(net, ['a', 'high', 'c']);
    expect(segmentAt(net, path, 1)).toEqual({ seg: 'a', segIdx: 1 });
    expect(segmentAt(net, path, 4.5)).toEqual({ seg: 'high', segIdx: 2.5 });
    expect(segmentAt(net, path, 9)).toEqual({ seg: 'c', segIdx: 2 });
  });
});

describe('variantDeltaKm', () => {
  it('is the variant’s length minus the replaced segments’ length', () => {
    expect(variantDeltaKm(net, net.variants[0])).toBe(2); // 5 km instead of 3 km
  });
});
