// scripts/probar-rag.js
// Prueba la búsqueda sin abrir el chat: muestra qué textos encontraría el bot.
//
//   node scripts/probar-rag.js "¿qué pasa cuando morimos?"
//   node scripts/probar-rag.js "explícame Juan 3:16"

require('dotenv').config();
const { buscarContexto } = require('../rag/buscar');

(async () => {
  const pregunta = process.argv.slice(2).join(' ') || '¿Por qué los adventistas guardan el sábado?';
  console.log(`Pregunta: ${pregunta}\n`);
  const t0 = Date.now();
  const fragmentos = await buscarContexto(pregunta);
  console.log(`${fragmentos.length} textos en ${Date.now() - t0} ms\n`);
  for (const f of fragmentos) {
    const puntaje =
      f.similitud != null ? ` (${f.similitud.toFixed(3)})` : f.citadaPorEgw ? ' (citado por EGW)' : ' (cita exacta)';
    console.log(`• ${f.obra} — ${f.referencia}${puntaje}`);
    console.log(`  ${f.texto.slice(0, 220).replace(/\s+/g, ' ')}...\n`);
  }
})();
