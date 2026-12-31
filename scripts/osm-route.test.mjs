import { describe, expect, it } from 'vitest';
import { mainLineWayIds } from './osm-route.mjs';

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
