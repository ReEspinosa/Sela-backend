// middleware/seguridad.js
// Protecciones del backend:
//   - CORS: solo sela.mx (y localhost para desarrollo) pueden llamar a la API.
//   - Límites de uso del chat, pensados para eventos con mucha gente en la misma red:
//       * por dispositivo (header X-Sela-Cliente que manda el frontend; si no viene, la IP)
//       * por IP, alto, porque 200 personas en el mismo WiFi comparten IP
//       * global por día, como "freno de emergencia" para los costos
//   - Límite del formulario de estudio bíblico por IP.
// Todo vive en memoria: con una sola instancia de Render es suficiente. Si algún
// día hay varias instancias, esto se mueve a Supabase o Redis.

const cors = require('cors');

const num = (v, def) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : def);

const LIMITES = {
  chatPorCliente: num(process.env.LIMITE_CHAT_CLIENTE, 20), // preguntas por hora por dispositivo
  chatPorIp: num(process.env.LIMITE_CHAT_IP, 400),           // preguntas por hora por IP (WiFi compartido)
  chatPorDia: num(process.env.LIMITE_CHAT_DIA, 5000),        // preguntas por día en total
  estudioPorIp: num(process.env.LIMITE_ESTUDIO_IP, 5),       // solicitudes por hora por IP
};

const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------
const ORIGENES = (process.env.CORS_ORIGINS || 'https://sela.mx,https://www.sela.mx,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const corsSela = cors({
  origin(origin, cb) {
    // Sin origin = curl, Render health checks, apps nativas: se permite.
    if (!origin) return cb(null, true);
    if (ORIGENES.includes(origin)) return cb(null, true);
    // Previews de Vercel del proyecto (sela-frontend-xxxx.vercel.app)
    if (/^https:\/\/sela-frontend[a-z0-9-]*\.vercel\.app$/.test(origin)) return cb(null, true);
    return cb(null, false);
  },
  methods: ['GET', 'POST'],
  maxAge: 86400,
});

// ---------------------------------------------------------------------------
// Contadores en memoria (ventana fija)
// ---------------------------------------------------------------------------
function contador(ventanaMs) {
  const mapa = new Map(); // clave -> { n, reinicio }
  setInterval(() => {
    const ahora = Date.now();
    for (const [k, v] of mapa) if (v.reinicio <= ahora) mapa.delete(k);
  }, 10 * 60 * 1000).unref();

  return {
    // Devuelve { ok, restantes, reintentarEn }
    usar(clave, maximo) {
      const ahora = Date.now();
      let e = mapa.get(clave);
      if (!e || e.reinicio <= ahora) {
        e = { n: 0, reinicio: ahora + ventanaMs };
        mapa.set(clave, e);
      }
      if (e.n >= maximo) return { ok: false, reintentarEn: Math.ceil((e.reinicio - ahora) / 1000) };
      e.n += 1;
      return { ok: true, restantes: maximo - e.n };
    },
  };
}

const porCliente = contador(HORA);
const porIp = contador(HORA);
const porDia = contador(DIA);
const estudioIp = contador(HORA);

function ipDe(req) {
  return req.ip || req.socket?.remoteAddress || 'desconocida';
}

function rechazar(res, segundos, mensaje) {
  res.set('Retry-After', String(segundos));
  return res.status(429).json({ error: mensaje, reintentarEn: segundos });
}

function limiteChat(req, res, next) {
  const ip = ipDe(req);
  const cliente = String(req.get('X-Sela-Cliente') || '').slice(0, 64) || `ip:${ip}`;

  const global = porDia.usar('global', LIMITES.chatPorDia);
  if (!global.ok) {
    console.warn('Límite diario global del chat alcanzado');
    return rechazar(res, global.reintentarEn, 'El Asistente Bíblico recibió muchísimas preguntas hoy. Vuelve a intentarlo más tarde.');
  }
  const r1 = porIp.usar(ip, LIMITES.chatPorIp);
  if (!r1.ok) return rechazar(res, r1.reintentarEn, 'Hay demasiadas preguntas desde esta red. Espera unos minutos e inténtalo de nuevo.');
  const r2 = porCliente.usar(cliente, LIMITES.chatPorCliente);
  if (!r2.ok) {
    const min = Math.ceil(r2.reintentarEn / 60);
    return rechazar(res, r2.reintentarEn, `Hiciste muchas preguntas seguidas. Podrás seguir en ${min} minuto${min === 1 ? '' : 's'}.`);
  }
  next();
}

function limiteEstudio(req, res, next) {
  const r = estudioIp.usar(ipDe(req), LIMITES.estudioPorIp);
  if (!r.ok) return rechazar(res, r.reintentarEn, 'Recibimos varias solicitudes desde aquí. Intenta de nuevo más tarde.');
  next();
}

module.exports = { corsSela, limiteChat, limiteEstudio, LIMITES };
