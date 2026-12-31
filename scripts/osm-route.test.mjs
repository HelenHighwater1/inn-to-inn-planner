import { describe, expect, it } from 'vitest';
import { buildNetwork, mainLineWayIds } from './osm-route.mjs';

const rel = (id, members) => ({
  type: 'relation',
  id,
  members: members.map(([type, ref, role = '']) => ({ type, ref, role })),
});

// superroute 1 -> stages 2, 3; stage 2 -> parts 21, 22 (nested like the West
// Highland Way). Stage 3 shares way 104 with part 22 at the stage boundary.
const hierarchy = [
  rel(1, [['relation', 2], ['relation', 3], ['relation', 9, 'alternative'], ['relation', 8, 'excursion']]),
  rel(2, [['relation', 21], ['relation', 22]]),
  rel(21, [['way', 101], ['way', 102], ['way', 900, 'excursion']]),
  rel(22, [['way', 103], ['way', 104], ['node', 5000], ['way', 901, 'approach'], ['way', 108, 'platform']]),
  rel(3, [['way', 104], ['way', 105, 'forward'], ['way', 106, 'backward'], ['way', 107, 'connection']]),
  rel(9, [['way', 902]]),
  rel(8, [['way', 903]]),
];

describe('mainLineWayIds', () => {
  it('follows nested stage relations in member order and skips off-main-line roles', () => {
    // 108 is a mis-tagged main-line way (role `platform`), as on the Speyside Way
    expect(mainLineWayIds(hierarchy, 1)).toEqual([101, 102, 103, 104, 108, 105, 106]);
  });

  it('drops excluded child relations even when tagged as main members', () => {
    expect(mainLineWayIds(hierarchy, 1, [22])).toEqual([101, 102, 104, 105, 106]);
  });

  it('needs only the relations it follows', () => {
    // alternative 9, excursion 8, and excluded part 22 are absent: none is required
    const partial = hierarchy.filter(r => ![8, 9, 22].includes(r.id));
    expect(mainLineWayIds(partial, 1, [22])).toEqual([101, 102, 104, 105, 106]);
    expect(() => mainLineWayIds(partial, 1)).toThrow(/relation 22 is missing/);
  });
});

// points ~111 m apart along a meridian, or along a parallel from a given point
const line = (n, lat0 = 0, lon0 = 0, dLat = 0.001, dLon = 0) =>
  Array.from({ length: n }, (_, i) => ({ lat: lat0 + i * dLat, lon: lon0 + i * dLon }));

describe('buildNetwork', () => {
  it('keeps a route with no variants as one segment named after it', () => {
    const net = buildNetwork([{ id: 'main', name: 'Main', pts: line(10) }]);
    expect(Object.keys(net.segments)).toEqual(['main']);
    expect(net.routes).toEqual([{ id: 'main', name: 'Main', path: ['main'] }]);
  });

  it('cuts the route where a variant leaves and rejoins, even if mapped backwards', () => {
    const main = line(11); // indices 0..10
    // a detour east from index 7 back to index 3, i.e. drawn against the route
    const detour = [main[7], { lat: 0.006, lon: 0.002 }, { lat: 0.004, lon: 0.002 }, main[3]];
    const net = buildNetwork(
      [{ id: 'main', name: 'Main', pts: main }],
      [{ id: 'high', name: 'High route', route: 'main', pts: detour }],
    );
    expect(net.routes[0].path).toEqual(['main-1', 'main-2', 'main-3']);
    expect(net.segments['main-1']).toHaveLength(4); // 0..3, junction vertex shared
    expect(net.segments['main-2'][0]).toEqual(main[3]);
    expect(net.segments['main-2'].at(-1)).toEqual(main[7]);
    expect(net.variants).toEqual([
      { id: 'high', name: 'High route', route: 'main', replaces: ['main-2'], path: ['high'] },
    ]);
    // oriented along the route: starts at the junction at index 3
    expect(net.segments.high[0]).toEqual(main[3]);
    expect(net.segments.high.at(-1)).toEqual(main[7]);
  });

  it('runs a joining route onto the shared section of the route it meets', () => {
    const frances = line(11);
    const primitivo = line(5, 0.005, -0.004, 0, 0.001); // ends at (0.005, 0) = frances[5]
    const net = buildNetwork([
      { id: 'frances', name: 'Francés', pts: frances },
      { id: 'primitivo', name: 'Primitivo', pts: primitivo, continueOn: 'frances' },
    ]);
    expect(net.routes.find(r => r.id === 'frances').path).toEqual(['frances-1', 'frances-2']);
    expect(net.routes.find(r => r.id === 'primitivo').path).toEqual(['primitivo', 'frances-2']);
    expect(net.segments['frances-2'][0]).toEqual(frances[5]);
  });

  it('refuses a route that joins a route which itself joins another', () => {
    const c = line(11);
    const b = line(5, 0.005, -0.004, 0, 0.001); // ends on c[5]
    const a = line(5, 0.002, -0.008, 0, 0.001); // ends on b[1]
    expect(() =>
      buildNetwork([
        { id: 'c', name: 'C', pts: c },
        { id: 'b', name: 'B', pts: b, continueOn: 'c' },
        { id: 'a', name: 'A', pts: a, continueOn: 'b' },
      ]),
    ).toThrow(/chained joins/);
  });

  it('refuses a variant whose id matches a generated route piece', () => {
    const main = line(11);
    const detour = [main[3], { lat: 0.004, lon: 0.002 }, { lat: 0.006, lon: 0.002 }, main[7]];
    // cutting "main" names its middle piece "main-2"
    expect(() =>
      buildNetwork([{ id: 'main', name: 'Main', pts: main }], [{ id: 'main-2', name: 'High', route: 'main', pts: detour }]),
    ).toThrow(/segment id "main-2"/);
  });

  it('refuses a variant that does not meet its route', () => {
    const far = line(3, 0.5, 0.5);
    expect(() =>
      buildNetwork([{ id: 'main', name: 'Main', pts: line(10) }], [{ id: 'x', name: 'X', route: 'main', pts: far }]),
    ).toThrow(/from route "main"/);
  });
});
