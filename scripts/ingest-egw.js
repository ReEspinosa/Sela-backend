// scripts/ingest-egw.js
// Sube a Supabase los libros de Elena G. de White que ya preparó extraer_egw.py.
//
//   python scripts/extraer_egw.py          (primero: PDFs -> rag/data/egw/*.jsonl)
//   node scripts/ingest-egw.js --dry-run   (cuenta fragmentos y costo, sin llaves)
//   node scripts/ingest-egw.js             (sube todo)
//   node scripts/ingest-egw.js CC DTG      (solo esos libros)
//
// Si se corta, vuelve a correrlo: se salta lo que ya tiene embedding.

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { revisarEnv, resumen, subirFragmentos } = require('../rag/subir');

const CARPETA = path.join(__dirname, '..', 'rag', 'data', 'egw');
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const siglas = args.filter((a) => !a.startsWith('--'));

async function main() {
  if (!fs.existsSync(CARPETA)) throw new Error('No existe rag/data/egw. Corre primero scripts/extraer_egw.py');
  const archivos = fs
    .readdirSync(CARPETA)
    .filter((f) => f.endsWith('.jsonl'))
    .filter((f) => !siglas.length || siglas.includes(f.replace('.jsonl', '')));

  const fragmentos = [];
  for (const a of archivos) {
    const lineas = fs.readFileSync(path.join(CARPETA, a), 'utf8').split('\n').filter(Boolean);
    const lista = lineas.map((l) => JSON.parse(l));
    console.log(`${a.padEnd(10)} ${resumen(lista)}`);
    fragmentos.push(...lista);
  }
  console.log(`TOTAL      ${resumen(fragmentos)}`);
  if (DRY_RUN) return;

  const supabase = revisarEnv();
  await subirFragmentos(supabase, fragmentos);
  console.log('Listo.');
}

main().catch((e) => {
  console.error('\nError:', e.message || e);
  process.exit(1);
});
