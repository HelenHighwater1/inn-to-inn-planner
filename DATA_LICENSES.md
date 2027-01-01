# Data licences

The trail and place data in `src/data/` and `data/` comes from open datasets that require credit. The app shows these credits in the map's attribution bar and the footer under the itinerary.

## OpenStreetMap (all trails)

Trail geometry, towns, lodging, food and distilleries on every trail come from [OpenStreetMap](https://www.openstreetmap.org/).

© OpenStreetMap contributors. Available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright).

## Xunta de Galicia albergue register (Camino Inglés, Camino Portugués, Camino Francés)

The Camino Inglés, Camino Portugués and Camino Francés data also include Galicia's register of tourist accommodation (REAT): the albergue labels, bed counts and public-network flags in their `src/data/<trek>/pois.json` (POIs with ids starting `xunta-` come only from the register), and the raw register in `data/raw/xunta-albergues.json`.

© Xunta de Galicia, [abertos.xunta.gal](https://abertos.xunta.gal/). Available under [Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/). We have adapted it: matched it to OpenStreetMap places, kept only albergues near the trail, and corrected or excluded entries in `data/overrides.<trek>.json`. Under ShareAlike, adaptations of the register must be shared under the same licence.

## Turismo de Portugal register of local lodging (Camino Portugués)

The Camino Portugués data also includes the hostels and albergues in Portugal's Registo Nacional de Alojamento Local (RNAL): the hostel and albergue labels and bed counts in `src/data/camino-portugues/pois.json` (POIs with ids starting `rnal-` come only from the register), and the raw extract in `data/raw/rnal-hostels.json`.

© Turismo de Portugal, [dadosabertos.turismodeportugal.pt](https://dadosabertos.turismodeportugal.pt/datasets/estabelecimentos-de-alojamento-local). Available under [Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). We have adapted it: kept only hostels and places named as albergues, tidied their names, matched them to OpenStreetMap places, and kept only those near the trail.

## Junta de Castilla y León register of tourist albergues (Camino Francés)

The Camino Francés data also includes Castilla y León's register of tourist albergues (Registro de Turismo): the albergue and hostel labels and bed counts in `src/data/camino-frances/pois.json` (POIs with ids starting `cyl-` come only from the register), and the raw extract in `data/raw/cyl-albergues.json`.

© Junta de Castilla y León, [datosabiertos.jcyl.es](https://datosabiertos.jcyl.es/web/jcyl/set/es/turismo/albergues_turisticos/1284211830763). Available under [Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). We have adapted it: placed entries without coordinates at their town, matched them to OpenStreetMap places, kept only those near the trail, and corrected or excluded entries in `data/overrides.camino-frances.json`.

## Other sources

- Elevation: EU-DEM and Mapzen terrain data via [OpenTopoData](https://www.opentopodata.org/).
- Photos: the places' own websites, Wikidata and Wikimedia Commons, under each image's own terms.
- Basemap tiles: [OpenFreeMap](https://openfreemap.org/), built from OpenStreetMap data.
