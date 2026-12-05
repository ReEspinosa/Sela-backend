require('dotenv').config();

const express = require('express');
const chatRoutes = require('./routes/chat');
const contactRoutes = require('./routes/contact');
const { corsSela, limiteChat, limiteEstudio } = require('./middleware/seguridad');

const app = express();
const PORT = process.env.PORT || 3000;

// Render pone un proxy delante: esto hace que req.ip sea la IP real de la persona.
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(corsSela);
app.use(express.json({ limit: '50kb' }));

app.use('/api/chat', limiteChat);
app.use('/api/estudio', limiteEstudio);
app.use('/api', chatRoutes);
app.use('/api', contactRoutes);

// También sirve para "despertar" el servidor desde el frontend.
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'sela-backend' });
});

// JSON mal formado o demasiado grande
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'El mensaje es demasiado largo.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Solicitud no válida.' });
  console.error(err);
  res.status(500).json({ error: 'Error del servidor.' });
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});
