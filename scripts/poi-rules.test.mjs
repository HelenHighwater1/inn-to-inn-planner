import { describe, expect, it } from 'vitest';
import { poiRules } from './poi-rules.mjs';

const scottish = {
  language: 'en',
  lodging: ['hotel', 'guest_house', 'hostel'],
  poiKinds: ['accommodation', 'food', 'town', 'distillery'],
};
const camino = {
  language: 'gl',
  lodging: ['hotel', 'guest_house', 'hostel'],
  poiKinds: ['accommodation', 'food', 'town'],
  placeTypes: ['city', 'town', 'village'],
  poiMaxDistM: { food: 500 },
};

describe('poiRules', () => {
  it('shows only the place types a trail lists, defaulting to hamlets and up', () => {
    expect(poiRules(scottish).classify({ place: 'hamlet', name: 'Tomnavoulin' })).toEqual({ kind: 'town', subtype: 'hamlet' });
    expect(poiRules(camino).classify({ place: 'hamlet', name: 'Sarandóns' })).toBeNull();
    expect(poiRules(camino).classify({ place: 'village', name: 'Neda' })).toEqual({ kind: 'town', subtype: 'village' });
  });

  it('tightens only the distance caps a trail sets', () => {
    const s = poiRules(scottish), c = poiRules(camino);
    expect([s.maxDistM('food'), s.maxDistM('accommodation'), s.maxDistM('distillery')]).toEqual([2500, 2500, 5000]);
    expect([c.maxDistM('food'), c.maxDistM('accommodation')]).toEqual([500, 2500]);
  });

  it('labels lodging named Albergue as an albergue, whether tagged hostel or guest_house', () => {
    const c = poiRules(camino);
    expect(c.classify({ tourism: 'hostel', name: 'Albergue de Peregrinos de Neda' }).subtype).toBe('albergue');
    expect(c.classify({ tourism: 'guest_house', name: 'Albergue Río Eume' }).subtype).toBe('albergue');
    expect(c.classify({ tourism: 'hostel', name: 'Hostel Sigüeiro' }).subtype).toBe('hostel');
    // a word inside another word does not count
    expect(c.classify({ tourism: 'hostel', name: 'Mundoalbergues' }).subtype).toBe('hostel');
  });

  it('relabels a guest house named like a hostel as a hostel', () => {
    const s = poiRules(scottish);
    for (const name of ['Newtonmore Hostel', 'Aviemore Bunkhouse', 'Inverness Backpackers', 'Glen Feshie Bothy'])
      expect(s.classify({ tourism: 'guest_house', name }).subtype, name).toBe('hostel');
    expect(s.classify({ tourism: 'guest_house', name: 'Hostelry House' }).subtype).toBe('guest_house'); // whole words only
    expect(s.classify({ tourism: 'hotel', name: 'Bothy Hotel' }).subtype).toBe('hotel'); // only guest houses
    // the Camino's pilgrim label stays more specific than hostel
    expect(poiRules(camino).classify({ tourism: 'guest_house', name: 'Albergue Río Eume' }).subtype).toBe('albergue');
  });

  it('leaves out whole-house and self-catering lets, whatever they are tagged', () => {
    expect(() => poiRules({ ...scottish, id: 'x', lodging: ['hotel', 'chalet'] })).toThrow(/self-catering/);
    expect(() => poiRules({ ...camino, id: 'x', lodging: ['apartment'] })).toThrow(/self-catering/);
    const s = poiRules(scottish);
    for (const name of ['Speyside Self Catering', 'Dorran Holiday Cottage', 'Rossal House Apartments', 'Ancarraig Lodges'])
      expect(s.classify({ tourism: 'guest_house', name }), name).toBeNull();
    // a cottage that sells B&B rooms, or a single lodge, is not a let
    expect(s.classify({ tourism: 'guest_house', name: 'Rose Cottage B&B' }).subtype).toBe('guest_house');
    expect(s.classify({ tourism: 'hotel', name: 'Grant Arms Lodge' }).subtype).toBe('hotel');
    expect(poiRules(camino).classify({ tourism: 'guest_house', name: 'Hotel apartamento Calle Pardiñas' }).subtype).toBe('guest_house');
  });

  it('labels a Spanish hostal as a hotel, not a guest house or hostel', () => {
    const c = poiRules(camino);
    expect(c.classify({ tourism: 'guest_house', name: 'Hostal Norte' }).subtype).toBe('hotel');
    expect(c.classify({ tourism: 'hostel', name: 'Hostal Airas Nunes' }).subtype).toBe('hotel');
    expect(c.classify({ tourism: 'hostel', name: 'Hostel Sigüeiro' }).subtype).toBe('hostel');
  });

  it('names a POI in the trail language, falling back to the plain name tag', () => {
    const c = poiRules(camino);
    expect(c.nameOf({ name: 'A Coruña', 'name:es': 'La Coruña', 'name:gl': 'A Coruña' })).toBe('A Coruña');
    expect(c.nameOf({ name: 'Betanzos', 'name:es': 'Betanzos de los Caballeros' })).toBe('Betanzos');
  });

  it('drops kinds the trail has no layer for', () => {
    expect(poiRules(camino).classify({ craft: 'distillery', name: 'Destilería' })).toBeNull();
    expect(poiRules(scottish).classify({ craft: 'distillery', name: 'Cardhu' })).toEqual({ kind: 'distillery', subtype: 'whisky distillery' });
  });
});
