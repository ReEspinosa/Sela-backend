// routes/chat.js
// Ruta del Asistente Bíblico. Recibe el historial de mensajes del frontend
// y lo reenvía a la API de DeepSeek EN STREAMING, para que el frontend pueda
// mostrar la respuesta palabra por palabra según se va generando.

const express = require('express');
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
- Si la pregunta no tiene relación con la fe, respóndela con amabilidad y redirige hacia esos temas.
- No uses emojis.

Reglas de formato — MUY IMPORTANTE, léelas con cuidado:
- Máximo 3 párrafos cortos. Nunca más de 4.
- CERO redundancia: di cada idea UNA sola vez. No repitas la misma idea con otras palabras, no expliques dos veces lo mismo, no uses pleonasmos ni frases de relleno.
- Cada oración debe aportar información nueva. Si una oración no agrega nada que la anterior no dijera, bórrala.
- Ve directo al grano desde la primera línea. Nada de introducciones largas tipo "Es una pregunta muy importante" o "Qué bueno que preguntas esto".
- Estructura: (1) respuesta directa con la cita bíblica, (2) el respaldo de Elena G. de White + la aplicación práctica en el mismo párrafo, (3) cierre breve de una o dos líneas, invitando a un estudio bíblico solo si aplica naturalmente, sin sonar insistente.
- Separa los párrafos con saltos de línea, sin títulos ni listas.
- Prioriza datos concretos (referencias exactas, hechos) sobre adjetivos y frases emotivas de relleno.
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

    const deepseekResponse = await fetch(DEEPSEEK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...historialLimpio],
        temperature: 0.3,
        max_tokens: 500, // CAMBIA: bajado de 900 a 500, respuestas más cortas = más rápidas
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
