import { describe, expect, it } from 'vitest';
import { applyEdits, diffPois, normalizeOverrides, reviewMarkdown, staleOverrides, suspiciousPois } from './poi-review.mjs';

const poi = (id, extra = {}) => ({ id, name: `P ${id}`, kind: 'food', lat: 57, lon: -3, distToTrailM: 100, ...extra });

describe('applyEdits', () => {
  it('sets fields, removes null ones, and ignores the reason note', () => {
    const pois = [poi('n1', { website: 'https://spam.example', imageUrl: 'x.png' }), poi('n2')];
    applyEdits(pois, { n1: { name: 'Real Name', website: null, imageUrl: null, reason: 'domain lapsed' } });
    expect(pois[0]).toEqual({ id: 'n1', name: 'Real Name', kind: 'food', lat: 57, lon: -3, distToTrailM: 100 });
    expect(pois[1]).toEqual(poi('n2'));
  });
});

describe('diffPois', () => {
  it('reports added, removed, and changed POIs, ignoring sub-50 m moves', () => {
    const prev = [poi('n1'), poi('n2', { phone: '1' }), poi('n3'), poi('n4')];
    const next = [
      poi('n1', { lat: 57.0003 }), // ~33 m: noise
      poi('n2', { phone: '2' }),
      poi('n4', { lat: 57.001 }), // ~111 m
      poi('n5'),
    ];
    const d = diffPois(prev, next);
    expect(d.added.map(p => p.id)).toEqual(['n5']);
    expect(d.removed.map(p => p.id)).toEqual(['n3']);
    expect(d.changed.map(c => [c.poi.id, c.fields.map(f => f.field)])).toEqual([
      ['n2', ['phone']],
      ['n4', ['position']],
    ]);
    expect(d.changed[0].fields[0]).toMatchObject({ from: '1', to: '2' });
  });

  it('reports a new or changed walking route, a popularity flag, and a big change in distance to trail', () => {
    const route = distM => ({ distM, coords: [[-3, 57], [-3.01, 57.01]] });
    const prev = [poi('n1'), poi('n2', { detour: route(2600) }), poi('n3'), poi('n4', { distToTrailM: 100 })];
    const next = [
      poi('n1', { detour: route(2500) }),
      poi('n2', { detour: route(3100) }),
      poi('n3', { popular: true }),
      poi('n4', { distToTrailM: 180 }), // under 100 m of change: noise
    ];
    expect(diffPois(prev, next).changed.map(c => [c.poi.id, c.fields])).toEqual([
      ['n1', [{ field: 'walking route', from: null, to: '2500 m walk' }]],
      ['n2', [{ field: 'walking route', from: '2600 m walk', to: '3100 m walk' }]],
      ['n3', [{ field: 'popular', from: null, to: true }]],
    ]);
    const far = diffPois([poi('n5', { distToTrailM: 100 })], [poi('n5', { distToTrailM: 1400 })]);
    expect(far.changed[0].fields).toEqual([{ field: 'to trail', from: '100 m', to: '1400 m' }]);
  });

  it('reports an albergue whose register beds or public-network status changed', () => {
    const prev = [poi('n1', { beds: 26, publicAlbergue: true }), poi('n2', { beds: 20 })];
    const next = [poi('n1', { beds: 30, publicAlbergue: true }), poi('n2', { beds: 20, publicAlbergue: true })];
    expect(diffPois(prev, next).changed.map(c => [c.poi.id, c.fields])).toEqual([
      ['n1', [{ field: 'beds', from: 26, to: 30 }]],
      ['n2', [{ field: 'publicAlbergue', from: null, to: true }]],
    ]);
  });

  it('counts a field that appears or disappears as a change', () => {
    const d = diffPois([poi('n1', { website: 'https://a.example' })], [poi('n1')]);
    expect(d.changed[0].fields).toEqual([{ field: 'website', from: 'https://a.example', to: null }]);
  });
});

describe('normalizeOverrides', () => {
  it('fills in missing keys and rejects an edit that would move a POI', () => {
    expect(normalizeOverrides({ exclude: { n1: 'closed' } })).toEqual({ exclude: { n1: 'closed' }, keep: {}, edit: {}, add: [] });
    expect(() => normalizeOverrides({ edit: { n1: { name: 'Fine' }, n2: { lat: 57.1, lon: -3.2 } } })).toThrow(
      /edit n2 changes lat, lon/,
    );
  });

  it('rejects an added POI without the fields the app reads', () => {
    const add = { name: 'Old Manse', kind: 'accommodation', subtype: 'bed_and_breakfast', lat: 57.37, lon: -3.35 };
    expect(normalizeOverrides({ add: [add] }).add).toEqual([add]);
    expect(() => normalizeOverrides({ add: [{ ...add, subtype: undefined }] })).toThrow(/add "Old Manse" is missing subtype/);
  });
});

describe('staleOverrides', () => {
  it('flags entries for POIs that are gone, but not an exclusion OSM still returns', () => {
    const o = normalizeOverrides({
      exclude: { n1: 'closed', n9: 'closed' },
      keep: { n2: 'worth the walk', n8: 'gone' },
      edit: { n3: { name: 'x' }, n7: { name: 'y' } },
    });
    const pois = [poi('n2'), poi('n3')];
    const fetched = new Set(['n1', 'n2', 'n3']);
    expect(staleOverrides(o, pois, fetched)).toEqual([
      { kind: 'exclude', id: 'n9' },
      { kind: 'keep', id: 'n8' },
      { kind: 'edit', id: 'n7' },
    ]);
  });
});

describe('suspiciousPois', () => {
  it('flags gambling-spam websites and photos, not ordinary words that contain the letters', () => {
    const pois = [
      poi('n1', { imageUrl: 'https://win88.capital/image/rtpslot.png' }),
      poi('n2', { website: 'https://site.example/non-gamstop-casinos' }),
      poi('n3', { website: 'https://alphabetinn.example', imageUrl: 'https://cdn.example/slotted-roof.jpg' }),
    ];
    expect(suspiciousPois(pois).map(p => p.id)).toEqual(['n1', 'n2']);
  });

  it('ignores a spam word that is part of the own name of the POI, but not other spam words', () => {
    const pois = [
      poi('n1', { name: 'Café Casino', website: 'https://cafecasino.gal/' }),
      poi('n2', { name: 'Casino Bar', website: 'https://casinobar.example/', imageUrl: 'https://x.example/poker.png' }),
    ];
    expect(suspiciousPois(pois).map(p => p.id)).toEqual(['n2']);
  });
});

describe('reviewMarkdown', () => {
  const base = { trekName: 'Test Way', trekId: 'test', osmBase: '2026-09-26T21:20:34Z', stale: [] };

  it('says there is nothing to compare on a first fetch', () => {
    const pois = [poi('n1')];
    const md = reviewMarkdown({ ...base, pois, prev: null, diff: diffPois([], pois) });
    expect(md).toContain('First fetch');
    expect(md).not.toContain('## Added');
  });

  it('lists changes with OSM links, links to check, and stale overrides', () => {
    const prev = [poi('n1'), poi('w2')];
    const pois = [poi('n1', { name: 'Renamed' }), poi('r3', { website: 'https://x.example/casino' })];
    const md = reviewMarkdown({ ...base, pois, prev, diff: diffPois(prev, pois), stale: [{ kind: 'keep', id: 'n8' }] });
    expect(md).toContain('1 added, 1 removed, 1 changed');
    expect(md).toContain('[P r3](https://www.openstreetmap.org/relation/3)');
    expect(md).toContain('[P w2](https://www.openstreetmap.org/way/2)');
    expect(md).toContain('| name | P n1 | Renamed |');
    expect(md).toContain('## Links to check');
    expect(md).toContain('- keep `n8`');
  });

  it('escapes names that would break a table cell or a link label', () => {
    const prev = [poi('n1', { name: 'Old' })];
    const pois = [poi('n1', { name: 'Bar | Grill [closed]' })];
    const md = reviewMarkdown({ ...base, pois, prev, diff: diffPois(prev, pois) });
    const row = md.split('\n').find(l => l.includes('n1') && l.includes('| name |'));
    expect(row).toContain('[Bar \\| Grill \\[closed\\]](https://www.openstreetmap.org/node/1)');
    // escaped pipes don't split the row: 5 cells
    expect(row.replaceAll('\\|', '').split('|')).toHaveLength(7);
  });
});
