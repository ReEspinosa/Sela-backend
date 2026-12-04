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
const CANT_EGW = 4;          // párrafos de EGW que se pasan al modelo
const CANDIDATOS_EGW = 16;   // se buscan más para poder elegir de libros distintos
const LIBROS_EGW = 3;        // se intenta cubrir hasta 3 libros distintos
const MAX_VERSICULOS_CITA = 12;
const CITAS_DE_EGW = 4;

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
const CITA = new RegExp(`(?:^|[^\\p{L}\\d])(${ALTERNATIVAS})\\.?\\s*(\\d{1,3})\\s*[:.,]\\s*(\\d{1,3})(?:\\s*[-–,]\\s*(\\d{1,3}))?`, 'giu');

function encontrarCitas(texto, max = 3) {
  const citas = [];
  const t = normalizar(texto);
  for (const m of t.matchAll(CITA)) {
    const libro = NOMBRES.get(m[1].replace(/\s+/g, ' ')) || NOMBRES.get(m[1].replace(/\s+/g, ''));
    if (!libro) continue;
    const cap = Number(m[2]);
    const desde = Number(m[3]);
    let hasta = Math.min(Number(m[4] || m[3]), desde + MAX_VERSICULOS_CITA - 1);
    if (hasta < desde) hasta = desde; // "Juan 3:16, 2 Timoteo..." -> solo 3:16
    const clave = `${libro.num}:${cap}:${desde}`;
    if (citas.some((c) => `${c.num}:${c.cap}:${c.desde}` === clave)) continue;
    citas.push({ ...libro, cap, desde, hasta });
  }
  return citas.slice(0, max);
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

// Elige párrafos de EGW de libros distintos: primero el mejor de cada libro (hasta
// LIBROS_EGW libros), luego completa con los siguientes mejores. Así la respuesta
// puede citar, por ejemplo, El camino a Cristo + El Deseado + El conflicto.
function variarLibros(candidatos) {
  const elegidos = [];
  const libros = new Set();
  for (const f of candidatos) {
    if (libros.size >= LIBROS_EGW) break;
    if (!libros.has(f.obra)) {
      libros.add(f.obra);
      elegidos.push(f);
    }
  }
  for (const f of candidatos) {
    if (elegidos.length >= CANT_EGW) break;
    if (!elegidos.includes(f)) elegidos.push(f);
  }
  return elegidos;
}

// ---------------------------------------------------------------------------
// Búsqueda principal
// ---------------------------------------------------------------------------
async function buscarContexto(pregunta) {
  const db = cliente();
  if (!db || !pregunta?.trim()) return [];

  try {
    // 1. Pasajes que la persona citó ("explícame Juan 3:16").
    const pedidas = await traerCitas(db, encontrarCitas(pregunta));

    // 2. Vector de la pregunta. Si citó un pasaje, se busca con el TEXTO del pasaje,
    //    no con "Juan 3:16" (el número no dice nada del tema).
    const paraBuscar = [pregunta, ...pedidas.map((p) => p.texto)].join('\n').slice(0, 2000);
    const [vector] = await embeddings([paraBuscar]);
    const params = { query_embedding: vector, query_texto: pregunta.slice(0, 500) };

    const [biblia, egw] = await Promise.all([
      db.rpc('buscar_fragmentos', { ...params, cantidad: CANT_BIBLIA, solo_fuente: 'biblia' }),
      db.rpc('buscar_fragmentos', { ...params, cantidad: CANDIDATOS_EGW, solo_fuente: 'egw' }),
    ]);
    if (biblia.error) throw biblia.error;
    if (egw.error) throw egw.error;
    const egwVariado = variarLibros(egw.data || []);

    // 3. Versículos que citan los párrafos de EGW encontrados. La búsqueda en EGW es
    //    muy precisa en temas doctrinales y sus párrafos citan justo los textos clave
    //    (ej. estado de los muertos -> Eclesiastés 9:5, Salmos 146:4).
    const citadasPorEgw = await traerCitas(
      db,
      encontrarCitas(egwVariado.map((f) => f.texto).join('\n'), CITAS_DE_EGW),
    );

    // Orden: lo que pidió la persona, lo que cita EGW, búsqueda en la Biblia, EGW.
    const vistos = new Set();
    const unicos = (lista) =>
      lista.filter((f) => {
        if (vistos.has(f.referencia)) return false;
        vistos.add(f.referencia);
        return true;
      });
    const cantBiblia = citadasPorEgw.length >= 2 ? 3 : CANT_BIBLIA;
    return [
      ...unicos(pedidas),
      ...unicos(citadasPorEgw.map((c) => ({ ...c, exacta: false, citadaPorEgw: true }))),
      ...unicos(biblia.data || []).slice(0, cantBiblia),
      ...unicos(egwVariado),
    ];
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
    return `[${i + 1}] ${fuente} — ${f.referencia}${f.exacta ? ' (pasaje que pidió la persona)' : ''}${f.citadaPorEgw ? ' (texto clave citado por Elena G. de White)' : ''}\n${f.texto}`;
  });
  return bloques.join('\n\n');
}

// Devuelve el texto exacto de una referencia ("1 Samuel 16:7", "Salmos 23:1-3")
// como { referencia, texto } sin números de versículo, o null si no existe.
async function textoBiblico(ref) {
  const db = cliente();
  if (!db) return null;
  const [cita] = encontrarCitas(ref, 1);
  if (!cita) return null;
  const [r] = await traerCitas(db, [cita]);
  if (!r) return null;
  const texto = r.texto.replace(/(^|\s)\d{1,3}\s/g, '$1').replace(/\s+/g, ' ').trim();
  return { referencia: r.referencia, texto };
}

module.exports = { buscarContexto, formatearContexto, encontrarCitas, textoBiblico };
