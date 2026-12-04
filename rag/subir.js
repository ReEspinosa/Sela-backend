// rag/subir.js
// Código compartido por los scripts de ingesta: embeddings con OpenAI y subida
// a la tabla `fragmentos` de Supabase, reanudable si se corta.

const EMBEDDING_MODEL = 'text-embedding-3-small';
const LOTE = 100;

function revisarEnv() {
  for (const v of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY']) {
    if (!process.env[v]) throw new Error(`Falta ${v} en el .env`);
  }
  const { createClient } = require('@supabase/supabase-js');
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}

async function embeddings(textos) {
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({ model: EMBEDDING_MODEL, input: textos }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${await res.text()}`);
  const json = await res.json();
  return json.data.map((d) => d.embedding);
}

function resumen(fragmentos) {
  const caracteres = fragmentos.reduce((s, f) => s + f.texto.length, 0);
  const tokens = Math.round(caracteres / 3.5);
  return `${fragmentos.length} fragmentos, ~${tokens.toLocaleString()} tokens (~US$${((tokens / 1e6) * 0.02).toFixed(3)})`;
}

// Sube los fragmentos de una obra; se salta los que ya tienen embedding.
async function subirFragmentos(supabase, fragmentos) {
  const porObra = new Map();
  for (const f of fragmentos) {
    if (!porObra.has(f.obra)) porObra.set(f.obra, []);
    porObra.get(f.obra).push(f);
  }

  for (const [obra, lista] of porObra) {
    const yaListos = new Set();
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await supabase
        .from('fragmentos')
        .select('referencia')
        .eq('obra', obra)
        .not('embedding', 'is', null)
        .range(desde, desde + 999);
      if (error) throw error;
      data.forEach((r) => yaListos.add(r.referencia));
      if (data.length < 1000) break;
    }

    const pendientes = lista.filter((f) => !yaListos.has(f.referencia));
    console.log(`${obra}: ${pendientes.length} pendientes de ${lista.length}`);

    for (let i = 0; i < pendientes.length; i += LOTE) {
      const lote = pendientes.slice(i, i + LOTE);
      // El título de la obra va al inicio para que el embedding tenga contexto.
      const vectores = await embeddings(lote.map((f) => `${f.obra} (${f.referencia}): ${f.texto}`));
      const filas = lote.map((f, k) => ({ ...f, embedding: vectores[k] }));
      const { error } = await supabase.from('fragmentos').upsert(filas, { onConflict: 'fuente,obra,referencia' });
      if (error) throw error;
      process.stdout.write(`\r  ${Math.min(i + LOTE, pendientes.length)}/${pendientes.length}`);
    }
    if (pendientes.length) console.log();
  }
}

module.exports = { revisarEnv, embeddings, resumen, subirFragmentos };
