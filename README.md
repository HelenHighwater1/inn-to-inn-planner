# Inn-to-Inn Planner

An interactive planner for walking long-distance trails inn to inn. It currently covers the [Speyside Way](https://www.speysideway.org/) (Buckie to Newtonmore), the [Great Glen Way](https://www.highland.gov.uk/greatglenway) (Fort William to Inverness), the [Camino Inglés](https://www.caminodesantiago.gal/en/plan/the-routes/english-way) (Ferrol or A Coruña to Santiago de Compostela), and the [Camino Portugués](https://www.caminodesantiago.gal/en/plan/the-routes/portuguese-way) (Porto or Tui to Santiago, inland or along the coast), and the [Camino Francés](https://www.caminodesantiago.gal/en/make-plans/the-ways/french-way) (Saint-Jean-Pied-de-Port or Sarria to Santiago). Pick your overnight stops on the map and it builds a day-by-day itinerary with distances, climbing, and lodging/food options along the route.

Built with React, TypeScript, Vite, and [MapLibre GL](https://maplibre.org/). All map and POI data comes from OpenStreetMap — no Google APIs required.

## Features

- Trek picker in the header, grouped by region with each trek's emblem and tagline, switches between trails (and a trail's starts, as chips); each trek keeps its own saved itinerary
- Interactive map of the full trail with a custom muted MapLibre style
- Add stops from a town or inn popup on the map (or the + Add picker); drag numbered pins to adjust them
- Per-day itinerary cards with distance, elevation gain, and lunch-stop counts
- POI layers for towns, lodging, food, and distilleries — enriched with website links, images (OSM / Wikimedia / Wikipedia / site metadata), and contact info
- Pick lodging and lunch straight from map popups: a hotel within ~3 km of a stop becomes that stop's lodging (replacing any earlier pick, with a nights stepper) instead of adding a new stop — includes hand-added off-trail options (`add` in `data/overrides.<trek>.json`); a food spot in the middle 50% of a day can be chosen as that day's lunch
- Trails with several routes get route chips in the trek picker; config-listed variants (e.g. a high-level alternative) show as chips with their distance difference and as dashed lines on the map with a "Walk this way" popup
- Miles/feet ↔ km/meters unit toggle
- Itinerary state persists in the URL hash (shareable links carry the trek id)

## Development

```sh
npm install
npm run dev      # start dev server
npm run build    # typecheck + production build
npm run lint     # oxlint
```

## Data pipeline

Trail and POI data are pre-generated into `src/data/<trek>/` so the app is fully static; each trail's data is a separate file the app fetches only when that trail is opened. Each trail is configured in one file, `treks/<trek>.json`: its display names and direction labels, its trek-picker look (`region` section header, one-line `tagline`, `emblem` naming an SVG in `treks/emblems/`, and an `accent` hex color for the trail line and picker), default stops, OSM route relations (and child relations to exclude), countries, POI name language (`gl` keeps Galician names such as A Coruña, falling back to the plain `name` tag), default units, lodging tags, and POI layers. Optional `placeTypes` limits which `place=*` values show as towns (the Camino drops hamlets), and `poiMaxDistM` tightens how far off-trail a kind of POI may be, such as `{ "food": 500 }`. Lodging whose name says "Albergue" is labelled albergue. `primaryLodging` splits the lodging filter in two: the Camino's "Albergues" chip shows albergues and hostels, and an "Other lodging" chip, off by default, shows the rest. `xuntaAlbergues` merges Galicia's official albergue register into the POIs: each register entry marks the OSM lodging it matches as an albergue with its bed count (and whether it is in the public Xacobeo network), and entries OSM lacks are added with ids such as `xunta-H-CO-002501`. `rnalHostels` does the same in Portugal with the hostels and albergues in Turismo de Portugal's register of local lodging (RNAL, ids such as `rnal-12345`); many of its positions are only a street's or postcode's, so those match a same-named OSM place up to 400 m away and are not added on their own. `cylAlbergues` merges Castilla y León's register of tourist albergues on the Francés (ids such as `cyl-09-000003`); two thirds of its entries have only a locality, so those match an OSM place in that town by phone or a strict name match and are not added on their own. The app and the fetch scripts both read it; adding a trail means adding a config file and running the scripts. A trail's `routes` are separate starts the user picks between (a route can join another with `continueOn`; `startOn` starts it partway along another route's line, such as the Portugués from Tui, sharing that route's data; `trimStart` drops the part of a relation before the route's `start`, such as the Portugués Central relation south of Porto; and `role` builds it from the relation's ways with that member role, such as the Camino Inglés's A Coruña start mapped as `alternative`), and its `variants` are the only alternatives the app offers; other OSM alternatives stay out of the data. Set `reversible: false` to hide the direction toggle. Raw API responses are cached in `data/raw/` — re-run with `--refetch` to update them.

```sh
node scripts/fetch-trail.mjs <trek>   # OSM relations -> src/data/<trek>/network.json
node scripts/fetch-pois.mjs <trek>    # Overpass POIs near trail -> src/data/<trek>/pois.json
node scripts/fetch-xunta-albergues.mjs # Galicia's albergue register -> data/raw/xunta-albergues.json (needs unzip)
node scripts/fetch-rnal-hostels.mjs   # Portugal's hostel register -> data/raw/rnal-hostels.json
node scripts/fetch-cyl-albergues.mjs  # Castilla y León's albergue register -> data/raw/cyl-albergues.json
node scripts/google-place-ids.mjs <trek> # Google place IDs -> data/raw/<trek>-google-ids.json; then rerun fetch-pois
```

### Google place cards

Popups for lodging, food and distilleries that match a Google place show Google's [Places UI Kit](https://developers.google.com/maps/documentation/javascript/places-ui-kit/overview) card (photos, rating, type, opening hours, Google attribution and its own "Open in Maps" button). When the card can't show (no browser key, or Google refuses the place ID), an "Open in Google Maps" link stands in for it. Google's terms allow storing only place IDs, so `google-place-ids.mjs` saves just the ID of each POI's Google match (same name within 150 m), or `null` when none matched, and `fetch-pois` copies the IDs onto the POIs as `googlePlaceId`. It needs `GOOGLE_PLACES_API_KEY`, a pipeline key with Places API (New) and no website restriction (not the site's key). Each lookup is one Text Search Pro request; IDs already looked up are skipped, so a run stopped by a daily SearchText cap continues where it stopped.

The card loads only when the site is built with a browser key in `VITE_GOOGLE_MAPS_API_KEY` (in Vercel: Project Settings → Environment Variables, then redeploy). Without it, nothing loads from Google and matched places get only the link. The key needs Maps JavaScript API and Places UI Kit enabled and allowed (Places API (New) isn't used by it), a website restriction to the site's address, and a daily cap on Places UI Kit queries. Each card shown is one Places UI Kit Query, the only SKU it bills; the card's own calls to the Places API don't count against that API's quotas. Linked from the map: `public/terms.html` and `public/privacy.html`.

Each POI fetch also writes `data/review/<trek>.md`: what changed against the previous `pois.json` (added, removed, and changed POIs with OSM links, including walking routes and distance to the trail), websites or photos that look like gambling spam (a lapsed domain), and overrides that no longer match anything. Read it before committing new data. Photo lookups from Wikidata and Wikipedia retry when the APIs throttle them, and the fetch stops with an error rather than writing data with photos silently missing; rerun it later. Vetting decisions live in `data/overrides.<trek>.json` and apply on every fetch: `exclude` drops a POI, `keep` keeps one beyond the distance catchment, `edit` patches fields (`null` removes one, e.g. a hijacked website; to move a POI, exclude it and add it instead), and `add` adds POIs OSM lacks. Entries are keyed by POI id, such as `n123`, with a reason.

`network.json` holds the trail as segments cut where variants and joining routes meet it, plus each route and variant as a list of those segments; each POI records its position on a segment. `<trek>` is `speyside` (OSM relation 1026251) or `great-glen-way` (relation 126572); it defaults to `speyside`.

Data sources: [OpenStreetMap](https://www.openstreetmap.org/) (© OSM contributors, ODbL), [Overpass API](https://overpass-api.de/), [OpenTopoData](https://www.opentopodata.org/) for elevation, Wikimedia/Wikipedia for images, [Valhalla](https://valhalla.openstreetmap.de/) for off-trail detour routing, [OpenFreeMap](https://openfreemap.org/) for basemap tiles, the Xunta de Galicia's register of tourist accommodation ([REAT](https://abertos.xunta.gal/), CC BY-SA 4.0) for Galician albergues, and Turismo de Portugal's register of local lodging ([RNAL](https://dadosabertos.turismodeportugal.pt/datasets/estabelecimentos-de-alojamento-local), CC BY 4.0) for Portuguese hostels, and the Junta de Castilla y León's register of tourist albergues ([datosabiertos.jcyl.es](https://datosabiertos.jcyl.es/), CC BY 4.0) for albergues in Castilla y León. Licences and credits: [DATA_LICENSES.md](DATA_LICENSES.md).
