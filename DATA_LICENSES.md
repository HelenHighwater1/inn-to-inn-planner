# Data licences

The trail and place data in `src/data/` and `data/` comes from open datasets that require credit. The app shows these credits in the map's attribution bar.

## OpenStreetMap (all trails)

Trail geometry, towns, lodging, food and distilleries on every trail come from [OpenStreetMap](https://www.openstreetmap.org/).

© OpenStreetMap contributors. Available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright).

## Xunta de Galicia albergue register (Camino Inglés)

The Camino Inglés data also includes Galicia's register of tourist accommodation (REAT): the albergue labels, bed counts and public-network flags in `src/data/camino-ingles/pois.json` (POIs with ids starting `xunta-` come only from the register), and the raw register in `data/raw/xunta-albergues.json`.

© Xunta de Galicia, [abertos.xunta.gal](https://abertos.xunta.gal/). Available under [Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/). We have adapted it: matched it to OpenStreetMap places, kept only albergues near the trail, and corrected or excluded entries in `data/overrides.camino-ingles.json`. Under ShareAlike, adaptations of the register must be shared under the same licence.

## Other sources

- Elevation: EU-DEM and Mapzen terrain data via [OpenTopoData](https://www.opentopodata.org/).
- Photos: the places' own websites, Wikidata and Wikimedia Commons, under each image's own terms.
- Basemap tiles: [OpenFreeMap](https://openfreemap.org/), built from OpenStreetMap data.
