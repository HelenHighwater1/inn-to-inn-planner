// Which OSM features fetch-pois keeps for a trail, and how far off-trail, from
// the trail's config (treks/<id>.json). The Overpass query and the classifier
// both use these tag lists.

export const FOOD = ['restaurant', 'cafe', 'pub', 'bar', 'fast_food', 'bistro'];
const HOSTEL_WORDS = /\b(hostel|bunkhouse|backpackers|albergue|bothy)\b/i;
const DEFAULT_PLACES = ['city', 'town', 'village', 'hamlet'];
const MAX_DIST_M = 2500;
// distilleries get a wider net: they're detour destinations, not just on-trail stops
const DEFAULT_MAX_DIST_M = { distillery: 5000 };

export function poiRules(trek) {
  const lodging = trek.lodging;
  const kinds = new Set(trek.poiKinds);
  // place=* values shown as towns; a trail with many hamlets can drop them
  const places = trek.placeTypes ?? DEFAULT_PLACES;
  // the name in the trail's language (name:gl keeps "A Coruña"), else the plain name tag
  const nameOf = t => t[`name:${trek.language}`] ?? t.name ?? null;

  function classifyTags(t) {
    // distilleries first: many also carry tourism=attraction / amenity tags
    if (t.craft === 'distillery' || t.man_made === 'distillery' || (t.distillery && t.distillery !== 'no')) {
      const subtype = !t.product || t.product === 'whisky' ? 'whisky distillery' : `${t.product} distillery`;
      return { kind: 'distillery', subtype };
    }
    // classify by the tag value that matched, not by which key is present: a visitor
    // centre with a café is tourism=information + amenity=cafe, i.e. food
    if (lodging.includes(t.tourism)) {
      // pilgrim albergues are tagged hostel or guest_house; their name says what they are
      const name = nameOf(t) ?? '';
      if (/\balbergue\b/i.test(name)) return { kind: 'accommodation', subtype: 'albergue' };
      // a dorm-style place mapped as a guest house is a hostel to a walker
      if (t.tourism === 'guest_house' && HOSTEL_WORDS.test(name)) return { kind: 'accommodation', subtype: 'hostel' };
      return { kind: 'accommodation', subtype: t.tourism };
    }
    if (FOOD.includes(t.amenity)) return { kind: 'food', subtype: t.amenity };
    if (places.includes(t.place)) return { kind: 'town', subtype: t.place };
    return null;
  }

  return {
    lodging,
    kinds,
    places,
    nameOf,
    /** The POI kind and subtype for an OSM feature's tags, or null when the trail doesn't show it. */
    classify(tags = {}) {
      const c = classifyTags(tags);
      return c && kinds.has(c.kind) ? c : null;
    },
    /** How far off-trail a POI of this kind may be; a trail can tighten one, e.g. food on the busy Camino. */
    maxDistM: kind => trek.poiMaxDistM?.[kind] ?? DEFAULT_MAX_DIST_M[kind] ?? MAX_DIST_M,
  };
}
