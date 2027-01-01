import { describe, expect, it } from 'vitest';
import { assembleWays, buildNetwork, mainLineWayIds, nearestComponent } from './osm-route.mjs';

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

  it('takes only ways with the given role, still following main-line stages', () => {
    // the Camino Inglés maps its A Coruña start as `alternative` ways of the main relation
    const tree = [
      rel(1, [['way', 1], ['way', 2, 'alternative'], ['relation', 2], ['relation', 9, 'alternative']]),
      rel(2, [['way', 3, 'alternative'], ['way', 4]]),
      rel(9, [['way', 5, 'alternative']]),
    ];
    expect(mainLineWayIds(tree, 1, [], 'alternative')).toEqual([2, 3]);
    expect(mainLineWayIds(tree, 1)).toEqual([1, 4]);
  });
});

describe('nearestComponent', () => {
  const way = (id, nodes, lat) => ({ id, nodes, geometry: nodes.map((_, i) => ({ lat, lon: i * 0.01 })) });

  it('keeps the connected stretch passing nearest the start, including ways beyond its first', () => {
    const ways = [
      way(1, [1, 2], 43.0),
      way(2, [2, 3], 43.0), // joins way 1 at node 2
      way(3, [7, 8], 43.4), // a separate stretch farther from the start
      way(4, [3, 4], 43.0),
    ];
    expect(nearestComponent(ways, { lat: 43.38, lon: 0 }).map(w => w.id)).toEqual([3]);
    expect(nearestComponent(ways, { lat: 43.05, lon: 0 }).map(w => w.id)).toEqual([1, 2, 4]);
  });
});

describe('assembleWays', () => {
  // a way from [id, [node, lat, lon]...]
  const way = (id, ...pts) => ({ id, nodes: pts.map(p => p[0]), geometry: pts.map(([, lat, lon]) => ({ lat, lon })) });
  const line = [way(1, [1, 0, 0], [2, 0.001, 0], [3, 0.002, 0]), way(2, [3, 0.002, 0], [4, 0.003, 0], [5, 0.004, 0], [6, 0.005, 0])];
  const ids = r => r.pts.map(p => `${p.lat},${p.lon}`);

  it('walks from the end nearest the start to the far end, ignoring a spur listed first', () => {
    const spur = way(9, [3, 0.002, 0], [10, 0.002, 0.002]);
    const r = assembleWays([spur, ...line], { lat: -0.001, lon: 0 });
    expect(ids(r)).toEqual(['0,0', '0.001,0', '0.002,0', '0.003,0', '0.004,0', '0.005,0']);
    expect(r.hops).toEqual([]);
  });

  it('starts at the node nearest the start with midway', () => {
    const r = assembleWays(line, { lat: 0.0011, lon: 0 }, { midway: true });
    expect(ids(r)[0]).toBe('0.001,0');
    expect(r.pts).toHaveLength(5);
  });

  it('crosses a ferry gap from a line end onto the middle of the next piece, up to the hop limit', () => {
    const before = way(1, [1, 0, 0], [2, 0.001, 0], [3, 0.002, 0]);
    // the far shore runs east-west, then north; the crossing lands on its middle node 22
    const after = way(2, [20, 0.01, -0.004], [21, 0.01, -0.002], [22, 0.01, 0], [23, 0.012, 0], [24, 0.014, 0]);
    const r = assembleWays([before, after], { lat: 0, lon: 0 });
    expect(ids(r)).toEqual(['0,0', '0.001,0', '0.002,0', '0.01,0', '0.012,0', '0.014,0']);
    expect(r.hops).toEqual([890]);
    expect(() => assembleWays([before, after], { lat: 0, lon: 0 }, { maxHopKm: 0.5 })).toThrow(/gaps of at most 0.5 km/);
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

  it('starts a later route partway along another, sharing its segments to the end', () => {
    const frances = line(11);
    const primitivo = line(5, 0.007, -0.004, 0, 0.001); // joins at frances[7]
    const net = buildNetwork([
      { id: 'frances', name: 'Francés', pts: frances },
      { id: 'sarria', name: 'From Sarria', startOn: 'frances', start: { lat: 0.00305, lon: 0.0001 } }, // nearest frances[3]
      { id: 'primitivo', name: 'Primitivo', pts: primitivo, continueOn: 'frances' },
    ]);
    expect(net.routes.map(r => r.id)).toEqual(['frances', 'sarria', 'primitivo']);
    expect(net.routes[0].path).toEqual(['frances-1', 'frances-2', 'frances-3']);
    expect(net.routes[1].path).toEqual(['frances-2', 'frances-3']);
    expect(net.routes[2].path).toEqual(['primitivo', 'frances-3']);
    expect(net.segments['frances-2'][0]).toEqual(frances[3]);
    expect(Object.keys(net.segments)).not.toContain('sarria'); // no line of its own
  });

  it('refuses a later start on a route without its own line, or too far from it', () => {
    const main = { id: 'main', name: 'Main', pts: line(11) };
    expect(() =>
      buildNetwork([main, { id: 'a', name: 'A', startOn: 'main', start: { lat: 0.003, lon: 0 } }, { id: 'b', name: 'B', startOn: 'a', start: { lat: 0.005, lon: 0 } }]),
    ).toThrow(/route "b" starts on "a"/);
    expect(() => buildNetwork([main, { id: 'a', name: 'A', startOn: 'main', start: { lat: 0.003, lon: 0.01 } }])).toThrow(
      /start of route "a" is \d+ m from route "main"/,
    );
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
