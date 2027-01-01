// Castilla y León's register of tourist albergues (Registro de Turismo), as
// data/raw/cyl-albergues.json. fetch-pois merges it into a trek that sets
// "cylAlbergues": true, as it does Galicia's register (fetch-xunta-albergues.mjs).
// Only about a third of the entries have coordinates; the rest carry their
// locality, and fetch-pois places them at that town.
//
// Licence: CC BY 4.0, Junta de Castilla y León (datosabiertos.jcyl.es,
// "Registro de albergues turísticos"). The app credits it in the footer under the itinerary.
//
//   node scripts/fetch-cyl-albergues.mjs

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'raw', 'cyl-albergues.json');
const URL = 'https://datosabiertos.jcyl.es/web/jcyl/risp/es/turismo/albergues_turisticos/1284211830763.csv';

const res = await fetch(URL);
if (!res.ok) throw new Error(`${URL}: HTTP ${res.status}`);
const text = new TextDecoder('latin1').decode(await res.arrayBuffer());

// ";"-separated, every field quoted, CRLF lines
const parseLine = line => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map(m => m[1].replaceAll('""', '"').trim());
const [header, ...rows] = text.split(/\r?\n/).filter(l => l.trim()).map(parseLine);
const col = name => {
  const i = header.indexOf(name);
  if (i < 0) throw new Error(`register has no "${name}" column: ${header.join(', ')}`);
  return i;
};
const C = {
  id: col('N.Registro'), type: col('Tipo'), name: col('Nombre'), locality: col('Localidad'), municipality: col('Municipio'),
  phone: col('Teléfono 1'), beds: col('Plazas'), lon: col('GPS.Longitud'), lat: col('GPS.Latitud'),
};

// names are upper case in the register: "EL  PUNTIDO" -> "El Puntido"
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'en']);
const titleCase = s =>
  s
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/^(['"(]?)(\p{L})/u, (_, p, c) => p + c.toUpperCase())))
    .join(' ');
const num = s => (s ? +s.replace(',', '.') : NaN);

const albergues = rows.map(r => {
  const lat = num(r[C.lat]), lon = num(r[C.lon]);
  const placed = Number.isFinite(lat) && Number.isFinite(lon) && lat > 40 && lon < -1;
  return {
    id: r[C.id].replace('/', '-'),
    name: titleCase(r[C.name]),
    // the register's own type: those on the Caminos a Santiago are pilgrim albergues
    pilgrim: /Caminos a Santiago/i.test(r[C.type]),
    beds: +r[C.beds] || undefined,
    ...(placed ? { lat, lon } : {}),
    ...(r[C.phone] ? { phone: r[C.phone] } : {}),
    locality: titleCase(r[C.locality]),
    municipality: titleCase(r[C.municipality]),
  };
});

writeFileSync(OUT, JSON.stringify({ source: URL, licence: 'CC BY 4.0, Junta de Castilla y León', albergues }, null, 1) + '\n');
console.log(`wrote ${albergues.length} albergues (${albergues.filter(a => a.lat).length} with coordinates) to ${OUT}`);
