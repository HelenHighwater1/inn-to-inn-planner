// Galicia's official register of albergues (public Xacobeo network and private
// tourist albergues), from the Xunta's REAT accommodation directory, as
// data/raw/xunta-albergues.json. fetch-pois merges it into a trek that sets
// "xuntaAlbergues": true.
//
// Licence: CC BY-SA 4.0, Xunta de Galicia / Turismo de Galicia
// (abertos.xunta.gal dataset 0022). The app credits it on the map.
//
//   node scripts/fetch-xunta-albergues.mjs
// Needs `unzip` on PATH (the directory is published as .xlsx).

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'raw', 'xunta-albergues.json');
const URL = 'https://descargascdn.xunta.gal/interno/smarxa/reat_directorio-alojamientos_esp.xlsx';

const res = await fetch(URL);
if (!res.ok) throw new Error(`${URL}: HTTP ${res.status}`);
const xlsx = join(mkdtempSync(join(tmpdir(), 'reat-')), 'reat.xlsx');
writeFileSync(xlsx, Buffer.from(await res.arrayBuffer()));

// an .xlsx is a zip of XML: shared strings plus one sheet of cells pointing at them
const part = p => execFileSync('unzip', ['-p', xlsx, p], { maxBuffer: 1 << 28 }).toString('utf8');
const unescape = s =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const strings = [...part('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m =>
  unescape([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')),
);
const rows = [...part('xl/worksheets/sheet1.xml').matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map(m => {
  const row = {};
  for (const c of m[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const v = c[3]?.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    if (v != null) row[c[1]] = / t="s"/.test(c[2]) ? strings[+v] : unescape(v);
  }
  return row;
});
const header = rows.find(r => r.A === 'signatura');
if (!header) throw new Error('REAT directory: no header row with "signatura"');
const records = rows
  .slice(rows.indexOf(header) + 1)
  .map(r => Object.fromEntries(Object.entries(header).map(([col, name]) => [name, (r[col] ?? '').trim()])));
const reference = rows.map(r => r.A).find(a => /^Fecha de referencia/.test(a ?? ''));

// names are upper case in the register: "ALBERGUE DE PEREGRINOS DE NEDA" -> "Albergue de Peregrinos de Neda"
const SMALL = new Set(['de', 'do', 'da', 'dos', 'das', 'del', 'la', 'las', 'los', 'el', 'e', 'y', 'o', 'a', 'en']);
const titleCase = s =>
  s
    .toLowerCase()
    .split(/(\s+)/)
    .map((w, i) =>
      // a word without vowels is an initialism (XXL, SCQ, KM0); also Roman numerals
      (!/[aeiouáéíóúü]/.test(w) && /\p{L}/u.test(w)) || /^(ii|iii|iv|vi|vii|viii|ix)$/.test(w)
        ? w.toUpperCase()
        : i > 0 && SMALL.has(w)
          ? w
          : w.replace(/^(['"“(]?)(\p{L})/u, (_, p, c) => p + c.toUpperCase()),
    )
    .join('')
    .replace(/\/(\p{L})/gu, (_, c) => `/${c.toUpperCase()}`);
const slug = s => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const num = s => +s.replace(',', '.');

const albergues = records
  .filter(r => r.tipo === 'ALBERGUES TURÍSTICOS' && r.latitud && r.longitud)
  .map(r => ({
    // the public network's albergues have no register number
    id: r.signatura || `public-${slug(r.denominacion)}`,
    name: titleCase(r.denominacion),
    public: r.categoria === 'ALBERGUE PÚBLICO XACOBEO',
    category: r.categoria,
    beds: +r.plazas || undefined,
    lat: num(r.latitud),
    lon: num(r.longitud),
    ...(r.telefono ? { phone: r.telefono } : {}),
    municipality: titleCase(r.municipio),
  }));

writeFileSync(OUT, JSON.stringify({ source: URL, licence: 'CC BY-SA 4.0, Xunta de Galicia', reference, albergues }, null, 1) + '\n');
console.log(`wrote ${albergues.length} albergues (${albergues.filter(a => a.public).length} public) to ${OUT}; ${reference}`);
