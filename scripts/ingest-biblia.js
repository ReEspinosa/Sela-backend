// scripts/ingest-biblia.js
// Carga la Biblia Reina-Valera 1909 (dominio público) a Supabase.
// Se corre UNA sola vez desde tu compu, no en Render.
//
//   node scripts/ingest-biblia.js --dry-run   -> solo arma los fragmentos y te dice
//                                               cuántos son y cuánto costaría (sin llaves)
//   node scripts/ingest-biblia.js             -> lo sube de verdad (necesita el .env)
//
// Variables en .env:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENAI_API_KEY
//
// Qué hace:
//   1. Descarga el JSON de la RV1909 (scrollmapper/bible_databases, Public Domain).
//   2. Guarda cada versículo en la tabla `versiculos` (para citas exactas).
//   3. Junta los versículos de cada capítulo en grupos de 4 -> `fragmentos`.
//   4. Calcula el embedding de cada fragmento con OpenAI y lo guarda.
// Si se corta a la mitad, vuelve a correrlo: usa upsert y se salta lo que ya tiene embedding.

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { LIBROS } = require('../rag/libros');
const { revisarEnv, resumen, subirFragmentos } = require('../rag/subir');

const FUENTE_URL =
  'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/SpaRV.json';
const CACHE = path.join(__dirname, '..', 'rag', 'data', 'SpaRV1909.json');

const VERSION = 'RV1909';
const VERSICULOS_POR_FRAGMENTO = 4;
const DRY_RUN = process.argv.includes('--dry-run');

async function cargarBiblia() {
  if (fs.existsSync(CACHE)) return JSON.parse(fs.readFileSync(CACHE, 'utf8'));
  console.log('Descargando RV1909...');
  const res = await fetch(FUENTE_URL);
  if (!res.ok) throw new Error(`No se pudo descargar la Biblia: ${res.status}`);
  const texto = await res.text();
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, texto);
  return JSON.parse(texto);
}

function limpiar(t) {
  return t.replace(/\s+/g, ' ').trim();
}

function armarDatos(biblia) {
  if (biblia.books.length !== 66) throw new Error(`Se esperaban 66 libros, vinieron ${biblia.books.length}`);

  const versiculos = [];
  const fragmentos = [];

  biblia.books.forEach((book, i) => {
    const libroNum = i + 1;
    const libro = LIBROS[i][0];

    for (const cap of book.chapters) {
      const vs = cap.verses.map((v) => ({
        version: VERSION,
        libro_num: libroNum,
        libro,
        capitulo: cap.chapter,
        versiculo: v.verse,
        texto: limpiar(v.text),
      }));
      versiculos.push(...vs);

      for (let j = 0; j < vs.length; j += VERSICULOS_POR_FRAGMENTO) {
        const grupo = vs.slice(j, j + VERSICULOS_POR_FRAGMENTO);
        const ini = grupo[0].versiculo;
        const fin = grupo[grupo.length - 1].versiculo;
        const referencia = `${libro} ${cap.chapter}:${ini}${fin !== ini ? `-${fin}` : ''}`;
        fragmentos.push({
          fuente: 'biblia',
          obra: VERSION,
          referencia,
          texto: grupo.map((v) => `${v.versiculo} ${v.texto}`).join(' '),
          metadata: { libro_num: libroNum, libro, capitulo: cap.chapter, desde: ini, hasta: fin },
        });
      }
    }
  });

  return { versiculos, fragmentos };
}

async function main() {
  const biblia = await cargarBiblia();
  const { versiculos, fragmentos } = armarDatos(biblia);

  console.log(`Versículos: ${versiculos.length}`);
  console.log(`Fragmentos: ${resumen(fragmentos)}`);
  console.log('Ejemplo:', fragmentos.find((f) => f.referencia.startsWith('Juan 3:13')));

  if (DRY_RUN) return;

  const supabase = revisarEnv();

  // 1. Versículos
  console.log('Subiendo versículos...');
  for (let i = 0; i < versiculos.length; i += 1000) {
    const { error } = await supabase
      .from('versiculos')
      .upsert(versiculos.slice(i, i + 1000), { onConflict: 'version,libro_num,capitulo,versiculo' });
    if (error) throw error;
    process.stdout.write(`\r  ${Math.min(i + 1000, versiculos.length)}/${versiculos.length}`);
  }
  console.log();

  // 2. Fragmentos con embedding (se salta los que ya estén)
  await subirFragmentos(supabase, fragmentos);
  console.log('Listo.');
}

main().catch((e) => {
  console.error('\nError:', e.message || e);
  process.exit(1);
});
