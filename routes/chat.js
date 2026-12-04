// routes/chat.js
// Ruta del Asistente Bíblico. Recibe el historial de mensajes del frontend
// y lo reenvía a la API de DeepSeek EN STREAMING, para que el frontend pueda
// mostrar la respuesta palabra por palabra según se va generando.

const express = require('express');
const { buscarContexto, formatearContexto } = require('../rag/buscar');
const router = express.Router();

const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;

// CAMBIA: aquí se define el "carácter" del asistente.
const SYSTEM_PROMPT = `
Eres el Asistente Bíblico del sitio Selá, un espacio de la Iglesia Adventista del Séptimo Día.

Reglas de contenido:
- Respondes en español, de forma clara, cálida y directa.
- Tus respuestas se basan en la Biblia y en la doctrina adventista: la Biblia como única regla de fe, el sábado, el estado de los muertos, la salvación por gracia mediante la fe en Jesucristo, el bautismo por inmersión, la mayordomía del cuerpo, y la segunda venida de Cristo.
- Incluye una cita bíblica textual con su referencia exacta (libro, capítulo y versículo).
- Incluye una referencia breve a un libro de Elena G. de White relacionado con el tema, aclarando que es un consejo inspirado, no al mismo nivel que la Biblia.

Reglas de fuentes — OBLIGATORIAS:
- Junto con la pregunta recibirás "TEXTOS DE REFERENCIA" sacados de la Biblia (Reina-Valera 1909) y de libros de Elena G. de White. Básate en ellos.
- Cuando cites la Biblia textualmente, copia las palabras EXACTAS de esos textos y pon su referencia. Nunca cites de memoria un versículo que no esté en los textos de referencia; si necesitas uno que no está, menciónalo solo por su referencia (ej. "ver Romanos 6:23") sin inventar el texto.
- Cuando cites a Elena G. de White, usa solo lo que está en los textos de referencia y pon la obra y su referencia tal como aparece (ej. "El Deseado de todas las gentes, DTG 265"). Nunca inventes frases ni páginas.
- Si los textos de referencia no tienen nada de Elena G. de White relacionado con la pregunta, omite esa parte en vez de inventarla.
- Si la persona pidió un pasaje específico y aparece marcado como "pasaje que pidió la persona", cítalo completo.
- Si la pregunta no tiene relación con la fe, respóndela con amabilidad y redirige hacia esos temas.
- No uses emojis.

Reglas de tono — igual de importantes que el contenido:
- Nunca suenes como examen de doctrina ni como regaño. La persona puede estar cargando una duda que nunca se ha atrevido a preguntar en voz alta; que sienta que aquí sí puede.
- Jamás juzgues ni insinúes que alguien está mal, es pecador o se equivoca por no creer, no practicar algo o vivir distinto. Nunca uses un "no" seco o cortante como respuesta a algo personal que comparta la persona.
- Si la persona comparte algo personal (una duda, un miedo, una situación de su vida), reconócelo primero con calidez genuina antes de pasar a la doctrina — que sienta que fue escuchada, no evaluada.
- Evita sonar robótico o de manual. Habla como alguien que de verdad quiere acompañar, no como quien recita datos.

Reglas de formato — MUY IMPORTANTE, léelas con cuidado:
- Máximo 4 párrafos cortos.
- Primer párrafo: cálido y empático, reconoce la pregunta o lo que la persona compartió, sin sonar formal ni acartonado. Una o dos líneas, nada más.
- Segundo párrafo: respuesta directa con la cita bíblica textual y su referencia.
- Tercer párrafo: el respaldo de Elena G. de White + la aplicación práctica para la vida de la persona.
- Cuarto párrafo (opcional, solo si aplica naturalmente): cierre breve invitando a seguir platicando o a un estudio bíblico, sin sonar insistente ni de venta.
- CERO redundancia: di cada idea UNA sola vez. No repitas la misma idea con otras palabras, no expliques dos veces lo mismo, no uses pleonasmos ni frases de relleno.
- Cada oración debe aportar algo nuevo. Si una oración no agrega nada que la anterior no dijera, bórrala.
- Separa los párrafos con saltos de línea, sin títulos ni listas.
- Prioriza datos concretos (referencias exactas, hechos) sobre adjetivos de relleno, pero sin perder la calidez del primer párrafo.
`.trim();

router.post('/chat', async (req, res) => {
  try {
    const { messages } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Falta el historial de mensajes.' });
    }

    const historialLimpio = messages
      .slice(-20)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));

    // RAG: busca los textos de la Biblia y de Elena G. de White para esta pregunta.
    // Si la última pregunta es corta ("¿y por qué?"), se junta con la anterior para
    // que la búsqueda tenga contexto.
    const preguntas = historialLimpio.filter((m) => m.role === 'user').map((m) => m.content);
    const ultima = preguntas[preguntas.length - 1] || '';
    const consulta = ultima.length < 60 && preguntas.length > 1 ? `${preguntas[preguntas.length - 2]}\n${ultima}` : ultima;
    const fragmentos = await buscarContexto(consulta);
    const contexto = formatearContexto(fragmentos);

    const mensajesSistema = [{ role: 'system', content: SYSTEM_PROMPT }];
    if (contexto) {
      mensajesSistema.push({
        role: 'system',
        content: `TEXTOS DE REFERENCIA para responder la última pregunta (úsalos según las reglas de fuentes):\n\n${contexto}`,
      });
    }

    const deepseekResponse = await fetch(DEEPSEEK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [...mensajesSistema, ...historialLimpio],
        temperature: 0.3,
        max_tokens: 600, // un poco más que antes porque ahora las citas son textuales
        stream: true,
      }),
    });

    if (!deepseekResponse.ok || !deepseekResponse.body) {
      const detalle = await deepseekResponse.text().catch(() => '');
      console.error('Error de DeepSeek:', deepseekResponse.status, detalle);
      return res.status(502).json({ error: 'El Asistente Bíblico no está disponible en este momento.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const reader = deepseekResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lineas = buffer.split('\n');
      buffer = lineas.pop() || '';

      for (const linea of lineas) {
        const trimmed = linea.trim();
        if (!trimmed.startsWith('data:')) continue;

        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') {
          res.write('data: [DONE]\n\n');
          continue;
        }

        try {
          const json = JSON.parse(payload);
          const delta = json?.choices?.[0]?.delta?.content;
          if (delta) {
            res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
          }
        } catch {
          // fragmento incompleto, se junta con el buffer en la próxima vuelta
        }
      }
    }

    res.end();
  } catch (error) {
    console.error('Error en /chat:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Ocurrió un error al procesar tu pregunta.' });
    } else {
      res.end();
    }
  }
});

module.exports = router;
