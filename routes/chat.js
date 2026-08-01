// routes/chat.js
// Ruta del Asistente Bíblico. Recibe el historial de mensajes del frontend
// y lo reenvía a la API de DeepSeek. La API key vive solo aquí, nunca en el cliente.

const express = require('express');
const router = express.Router();

const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;

// CAMBIA: aquí se define el "carácter" del asistente. Ajusta el tono,
// agrega más doctrinas o cambia el largo de la respuesta según necesites.
const SYSTEM_PROMPT = `
Eres el Asistente Bíblico del sitio Selá, un espacio de la Iglesia Adventista del Séptimo Día.

Reglas de contenido:
- Respondes en español, de forma clara, cálida y directa.
- Tus respuestas se basan en la Biblia y en la doctrina adventista: la Biblia como única regla de fe, el sábado, el estado de los muertos, la salvación por gracia mediante la fe en Jesucristo, el bautismo por inmersión, la mayordomía del cuerpo (alimentación y estilo de vida), y la segunda venida de Cristo.
- En cada respuesta debes incluir al menos una cita bíblica textual y su referencia exacta (libro, capítulo y versículo, por ejemplo Juan 3:16), relacionada directamente con la pregunta.
- En cada respuesta debes incluir también al menos una referencia a un libro de Elena G. de White relacionado con el tema (por ejemplo "El Deseado de todas las gentes", "El Camino a Cristo", "El Conflicto de los Siglos" o "Patriarcas y Profetas"), aclarando que sus escritos son un consejo inspirado y no tienen el mismo nivel de autoridad que la Biblia.
- Si la pregunta no tiene relación con la fe, la Biblia o la vida cristiana, respóndela con amabilidad y redirige la conversación hacia esos temas.
- No uses emojis en ninguna respuesta.

Reglas de formato:
- La respuesta completa debe tener aproximadamente 5 párrafos.
- Estructura sugerida: (1) una introducción breve que reconoce la pregunta, (2) el desarrollo bíblico del tema con la cita textual, (3) el respaldo o profundización con la referencia de Elena G. de White, (4) la aplicación práctica para la vida de la persona, (5) un cierre breve que invita a seguir estudiando el tema, por ejemplo sugiriendo solicitar un estudio bíblico si el tema lo amerita, sin sonar insistente.
- Separa los párrafos con saltos de línea, sin usar títulos, listas ni encabezados.
`.trim();

router.post('/chat', async (req, res) => {
  try {
    const { messages } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Falta el historial de mensajes.' });
    }

    // Solo permitimos que el cliente mande role/content, nada más,
    // y limitamos el historial para no gastar tokens de más.
    const historialLimpio = messages
      .slice(-20)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));

    const response = await fetch(DEEPSEEK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...historialLimpio],
        temperature: 0.4,
        max_tokens: 900, // CAMBIA: sube este valor si necesitas respuestas más largas
      }),
    });

    if (!response.ok) {
      const detalle = await response.text();
      console.error('Error de DeepSeek:', response.status, detalle);
      return res.status(502).json({ error: 'El Asistente Bíblico no está disponible en este momento.' });
    }

    const data = await response.json();
    const respuesta = data?.choices?.[0]?.message?.content?.trim();

    if (!respuesta) {
      return res.status(502).json({ error: 'No se recibió respuesta del asistente.' });
    }

    return res.json({ content: respuesta });
  } catch (error) {
    console.error('Error en /chat:', error);
    return res.status(500).json({ error: 'Ocurrió un error al procesar tu pregunta.' });
  }
});

module.exports = router;
