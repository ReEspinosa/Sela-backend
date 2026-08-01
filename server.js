require('dotenv').config();

const express = require('express');
const cors = require('cors');
const chatRoutes = require('./routes/chat');

const app = express();
const PORT = process.env.PORT || 3000;

// CAMBIA: en producción, restringe el origen a tu dominio real del frontend
// en vez de permitir cualquiera, por ejemplo:
// app.use(cors({ origin: 'https://sela-frontend.vercel.app' }));
app.use(cors());
app.use(express.json());

app.use('/api', chatRoutes);

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'sela-backend' });
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});
