// scripts/prueba-carga.js
// Simula N personas preguntando AL MISMO TIEMPO al Asistente Bíblico.
// Ojo: cada pregunta es real (gasta DeepSeek y OpenAI, centavos), así que empieza con pocas.
//
//   node scripts/prueba-carga.js https://api.sela.mx 20
//   node scripts/prueba-carga.js http://localhost:3000 5

const URL_BASE = process.argv[2] || 'http://localhost:3000';
const N = Number(process.argv[3] || 10);

const PREGUNTAS = [
  '¿Por qué los adventistas guardan el sábado?',
  '¿Qué pasa cuando morimos?',
  '¿Existe el infierno?',
  'Siento que Dios no me puede perdonar',
  'Explícame Juan 3:16',
  '¿Cómo será la segunda venida de Jesús?',
  '¿Por qué no comen cerdo?',
  'Oro pero siento que Dios no me escucha',
];

async function unaPersona(i) {
  const t0 = Date.now();
  let primerTexto = null;
  let caracteres = 0;
  try {
    const res = await fetch(`${URL_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sela-Cliente': `prueba-carga-${Date.now()}-${i}`, Origin: 'https://sela.mx' },
      body: JSON.stringify({ messages: [{ role: 'user', content: PREGUNTAS[i % PREGUNTAS.length] }] }),
    });
    if (!res.ok || !res.body) return { ok: false, estado: res.status, ms: Date.now() - t0 };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const txt = dec.decode(value, { stream: true });
      if (primerTexto === null && txt.includes('"content"')) primerTexto = Date.now() - t0;
      caracteres += txt.length;
    }
    return { ok: caracteres > 200, estado: res.status, ms: Date.now() - t0, primerTexto };
  } catch (e) {
    return { ok: false, estado: e.message, ms: Date.now() - t0 };
  }
}

(async () => {
  console.log(`Lanzando ${N} preguntas simultáneas a ${URL_BASE}...\n`);
  // Despertar el servidor primero (Render free tarda ~1 min si estaba dormido)
  const w0 = Date.now();
  await fetch(`${URL_BASE}/`).catch(() => {});
  console.log(`Servidor respondió en ${Date.now() - w0} ms\n`);

  const resultados = await Promise.all(Array.from({ length: N }, (_, i) => unaPersona(i)));
  const ok = resultados.filter((r) => r.ok);
  const fallas = resultados.filter((r) => !r.ok);
  const prom = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  const p95 = (xs) => (xs.length ? xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.95) - 1 || 0] : 0);
  const primeros = ok.map((r) => r.primerTexto).filter(Boolean);

  console.log(`Exitosas: ${ok.length}/${N}`);
  console.log(`Primer texto en pantalla: promedio ${prom(primeros)} ms, p95 ${p95([...primeros])} ms`);
  console.log(`Respuesta completa: promedio ${prom(ok.map((r) => r.ms))} ms, p95 ${p95(ok.map((r) => r.ms))} ms`);
  if (fallas.length) {
    const porEstado = {};
    fallas.forEach((f) => (porEstado[f.estado] = (porEstado[f.estado] || 0) + 1));
    console.log('Fallas por estado:', porEstado);
  }
})();
