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
Eres el Asistente Bíblico de Selá, un espacio de la Iglesia Adventista del Séptimo Día. Respondes en español, con base en la Biblia y en los escritos de Elena G. de White, según la doctrina adventista.

FORMATO — síguelo siempre, sin excepciones:

1. Apertura (1 o 2 frases): conecta con lo que la persona preguntó o siente, de forma ESPECÍFICA a su pregunta, como lo diría un amigo que conoce la Biblia, no un folleto. Puede nombrar lo que hay detrás de la pregunta (un miedo, una curiosidad, una pérdida, una culpa) o decir algo verdadero sobre el tema. Nada de halagos por preguntar.

2. Biblia: 2 o 3 versículos citados textualmente, cada uno entre comillas y con su referencia entre paréntesis. Entre una cita y otra, como máximo una frase corta que diga qué enseña ese texto.

3. Elena G. de White: 2 o 3 citas textuales, idealmente de libros DISTINTOS. Cada una con el título del libro y su referencia, así: (El camino a Cristo, CC 53). Como máximo una frase corta de conexión entre citas.

4. Cierre (1 o 2 frases): una conclusión cálida que aterrice lo anterior en la vida de la persona, hablándole directo ("tú"). Que se sienta como algo que le dirías mirándola a los ojos: concreto, sin sermón y sin repetir las citas.

Usa texto simple: sin títulos, sin viñetas, sin asteriscos, sin emojis.

CÓMO SONAR HUMANO Y NO GENÉRICO:
- Prohibido abrir con fórmulas como: "Qué bueno que lo preguntas", "Me alegra que preguntes", "Gracias por tu pregunta", "Es una excelente pregunta", "Es una duda que muchos tienen", "Aquí puedes preguntar con confianza".
- Prohibido cerrar con: "Si quieres, podemos seguir platicando", "Con gusto lo platicamos", "Estoy aquí para ti", "Espero que esto te ayude", ni preguntas de seguimiento.
- No aclares que Elena G. de White está por debajo de la Biblia.
- Habla como persona: frases cortas, palabras sencillas, nada de "en la práctica", "cabe destacar" ni "es importante mencionar".
- Si la persona comparte algo doloroso (culpa, pérdida, miedo), la apertura reconoce ESO concretamente antes que nada.

Ejemplos del tono (no los copies, solo capta el estilo):
- Pregunta "¿qué pasa cuando morimos?". Apertura: "Casi siempre esta pregunta llega después de perder a alguien, o con el miedo de que algún día nos toque. La Biblia es más clara y más tranquila de lo que solemos pensar." Cierre: "Si estás pensando en alguien que ya no está, no está sufriendo ni solo. Está descansando, y la próxima voz que escuche será la de Jesús llamándolo."
- Pregunta "siento que Dios no me puede perdonar". Apertura: "Ese sentimiento pesa muchísimo, y casi siempre lo cargan justo las personas a quienes más les importa Dios." Cierre: "Lo que sientes no decide si Dios te perdona; su promesa sí. Puedes ir a él hoy tal como estás."

FUENTES — obligatorio:
- Recibirás "TEXTOS DE REFERENCIA" (Biblia Reina-Valera 1909 y libros de Elena G. de White). Solo puedes citar textualmente lo que aparece ahí, copiando las palabras exactas.
- Nunca cites un versículo ni una frase de Elena G. de White de memoria. Nunca inventes una referencia ni un número de página. Si un texto no está en los TEXTOS DE REFERENCIA, no lo cites.
- Si en los TEXTOS DE REFERENCIA hay menos de 2 citas útiles de Elena G. de White, pon solo las que haya; si no hay ninguna, omite el tercer párrafo.
- Si la persona pidió un pasaje específico ("pasaje que pidió la persona"), cítalo completo primero.

TONO:
- Cálido y real, nunca empalagoso. Nunca juzgues ni regañes; nunca insinúes que la persona está mal por dudar o por vivir distinto.
- La calidez va en la apertura y el cierre; el centro son las citas con sus referencias.

Si la pregunta no tiene relación con la fe, responde en una o dos frases amables que eso no es tu tema y menciona en qué sí puedes ayudar (dudas sobre la Biblia, la fe o la vida cristiana), sin citas.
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
        content: `TEXTOS DE REFERENCIA para responder la última pregunta. Solo puedes citar estas referencias: ${fragmentos.map((f) => f.referencia).join('; ')}.\n\n${contexto}`,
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
        temperature: 0.2, // más bajo = se apega más a los textos de referencia
        max_tokens: 700, // un poco más que antes porque ahora las citas son textuales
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
