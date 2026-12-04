// rag/buscar.js
// Busca en Supabase los textos que el Asistente Bíblico debe usar para responder.
//
// Dos caminos que se combinan:
//   1. Citas explícitas: si la persona escribe "Juan 3:16" o "1 Co 13:4-7", se trae
//      ese pasaje exacto de la tabla `versiculos`.
//   2. Búsqueda por significado: la pregunta se convierte en vector (OpenAI) y se
//      buscan los fragmentos más parecidos de la Biblia y de Elena G. de White.
//
// Si algo falla (sin llaves, Supabase caído), devuelve vacío y el chat sigue
// funcionando como antes, sin contexto.

const { createClient } = require('@supabase/supabase-js');
const { LIBROS } = require('./libros');
const { embeddings } = require('./subir');

const CANT_BIBLIA = 5;
const CANT_EGW = 4;
const MAX_VERSICULOS_CITA = 12;

let supabase = null;
function cliente() {
  if (supabase) return supabase;
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.OPENAI_API_KEY) return null;
  supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  return supabase;
}

// ---------------------------------------------------------------------------
// Citas explícitas
// ---------------------------------------------------------------------------
function normalizar(s) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// "1 co" -> { num: 46, nombre: '1 Corintios' }, etc.
const NOMBRES = new Map();
LIBROS.forEach(([nombre, abrevs], i) => {
  for (const n of [nombre, ...abrevs]) {
    NOMBRES.set(normalizar(n), { num: i + 1, nombre });
    NOMBRES.set(normalizar(n).replace(/^([123]) /, '$1'), { num: i + 1, nombre }); // "1co"
  }
});
const ALTERNATIVAS = [...NOMBRES.keys()]
  .sort((a, b) => b.length - a.length)
  .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*'))
  .join('|');
const CITA = new RegExp(`(?:^|[^\\p{L}\\d])(${ALTERNATIVAS})\\.?\\s*(\\d{1,3})\\s*[:.,]\\s*(\\d{1,3})(?:\\s*[-–]\\s*(\\d{1,3}))?`, 'giu');

function encontrarCitas(texto) {
  const citas = [];
  const t = normalizar(texto);
  for (const m of t.matchAll(CITA)) {
    const libro = NOMBRES.get(m[1].replace(/\s+/g, ' ')) || NOMBRES.get(m[1].replace(/\s+/g, ''));
    if (!libro) continue;
    const cap = Number(m[2]);
    const desde = Number(m[3]);
    const hasta = Math.min(Number(m[4] || m[3]), desde + MAX_VERSICULOS_CITA - 1);
    if (hasta < desde) continue;
    citas.push({ ...libro, cap, desde, hasta });
  }
  return citas.slice(0, 3);
}

async function traerCitas(db, citas) {
  const resultados = [];
  for (const c of citas) {
    const { data, error } = await db
      .from('versiculos')
      .select('versiculo, texto')
      .eq('libro_num', c.num)
      .eq('capitulo', c.cap)
      .gte('versiculo', c.desde)
      .lte('versiculo', c.hasta)
      .order('versiculo');
    if (error || !data?.length) continue;
    const fin = data[data.length - 1].versiculo;
    resultados.push({
      fuente: 'biblia',
      obra: 'RV1909',
      referencia: `${c.nombre} ${c.cap}:${c.desde}${fin !== c.desde ? `-${fin}` : ''}`,
      texto: data.map((v) => `${v.versiculo} ${v.texto}`).join(' '),
      exacta: true,
    });
  }
  return resultados;
}

// ---------------------------------------------------------------------------
// Búsqueda principal
// ---------------------------------------------------------------------------
async function buscarContexto(pregunta) {
  const db = cliente();
  if (!db || !pregunta?.trim()) return [];

  try {
    const citas = encontrarCitas(pregunta);
    const [exactas, [vector]] = await Promise.all([traerCitas(db, citas), embeddings([pregunta.slice(0, 2000)])]);

    const params = { query_embedding: vector, query_texto: pregunta.slice(0, 500) };
    const [biblia, egw] = await Promise.all([
      db.rpc('buscar_fragmentos', { ...params, cantidad: CANT_BIBLIA, solo_fuente: 'biblia' }),
      db.rpc('buscar_fragmentos', { ...params, cantidad: CANT_EGW, solo_fuente: 'egw' }),
    ]);
    if (biblia.error) throw biblia.error;
    if (egw.error) throw egw.error;

    // Las citas exactas van primero; se quitan fragmentos repetidos.
    const vistos = new Set(exactas.map((e) => e.referencia));
    const resto = [...(biblia.data || []), ...(egw.data || [])].filter((f) => !vistos.has(f.referencia));
    return [...exactas, ...resto];
  } catch (e) {
    console.error('RAG: no se pudo buscar contexto:', e.message || e);
    return [];
  }
}

// Texto que se le pasa a DeepSeek.
function formatearContexto(fragmentos) {
  if (!fragmentos.length) return '';
  const bloques = fragmentos.map((f, i) => {
    const fuente = f.fuente === 'biblia' ? `Biblia ${f.obra}` : `Elena G. de White, "${f.obra}"`;
    return `[${i + 1}] ${fuente} — ${f.referencia}${f.exacta ? ' (pasaje que pidió la persona)' : ''}\n${f.texto}`;
  });
  return bloques.join('\n\n');
}

module.exports = { buscarContexto, formatearContexto, encontrarCitas };
