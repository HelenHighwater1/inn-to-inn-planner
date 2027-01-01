// Portugal's register of local lodging (Registo Nacional de Alojamento Local,
// RNAL): its hostels, and anything named as a pilgrim albergue, as
// data/raw/rnal-hostels.json. fetch-pois merges it into a trek that sets
// "rnalHostels": true, as it does Galicia's register (fetch-xunta-albergues.mjs).
//
// Licence: CC BY 4.0, Turismo de Portugal (dadosabertos.turismodeportugal.pt,
// "Estabelecimentos de Alojamento Local"). The app credits it in the footer under the itinerary.
//
//   node scripts/fetch-rnal-hostels.mjs

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'raw', 'rnal-hostels.json');
const LAYER = 'https://geo.turismodeportugal.pt/server/rest/services/TDP/OpenData_AL/MapServer/6';

const query = new URLSearchParams({
  where: "Modalidade='EstabelecimentoHospedagemHostel' OR UPPER(Denominacao) LIKE '%ALBERGUE%' OR UPPER(Denominacao) LIKE '%PEREGRIN%'",
  outFields: 'NrRNAL,Denominacao,Modalidade,NrUtentes,LatLong,FiabilidadeGeo,Concelho',
  returnGeometry: 'false',
  f: 'json',
});
const res = await fetch(`${LAYER}/query?${query}`);
if (!res.ok) throw new Error(`${LAYER}: HTTP ${res.status}`);
const { features, error } = await res.json();
if (error || !features) throw new Error(`${LAYER}: ${JSON.stringify(error)}`);

// "41,5487404029584  -8,42134404121784" (decimal commas; one or more spaces, or " ; ")
const latLon = s => {
  const [lat, lon] = (s ?? '').split(/\s*;\s*|\s+/).map(v => +v.replace(',', '.'));
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
};
// "NATURCONVIVIO, LDA" -> "Naturconvivio": company suffixes and quotes off, upper case tamed
const tidy = s => {
  const t = s.replace(/["“”]/g, '').replace(/,?\s+(lda|unipessoal|s\.?a)\.?$/gi, '').trim();
  return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, p, c) => p + c.toUpperCase()) : t;
};

const hostels = features
  .map(({ attributes: a }) => ({ a, at: latLon(a.LatLong) }))
  .filter(({ at }) => at)
  .map(({ a, at }) => ({
    id: String(a.NrRNAL),
    name: tidy(a.Denominacao),
    hostel: a.Modalidade === 'EstabelecimentoHospedagemHostel',
    beds: a.NrUtentes || undefined,
    ...at,
    // the register's own flag: an unreliable position may be a street or postcode centroid
    reliable: /^Fi[aá]vel$/.test(a.FiabilidadeGeo ?? ''),
    municipality: a.Concelho,
  }));

writeFileSync(OUT, JSON.stringify({ source: LAYER, licence: 'CC BY 4.0, Turismo de Portugal', hostels }, null, 1) + '\n');
console.log(`wrote ${hostels.length} hostels (${hostels.filter(h => h.reliable).length} reliably placed) to ${OUT}`);
