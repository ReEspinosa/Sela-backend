// routes/contact.js
// Recibe solicitudes de estudio bíblico.
// 1. Envía un correo de notificación a rebeca07e.r@gmail.com
// 2. Envía un correo de confirmación a la persona que llenó el formulario

const express = require('express');
const nodemailer = require('nodemailer');
const router = express.Router();

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD,
  },
});

router.post('/estudio', async (req, res) => {
  try {
    const { nombre, telefono, pais, correo, modalidad } = req.body;

    if (!nombre || !telefono || !pais || !correo || !modalidad) {
      return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
    }

    const modalidadTexto = modalidad === 'en-linea' ? 'En línea' : 'Presencial';

    // 1. Correo de notificación para ti
    await transporter.sendMail({
      from: `"Selá" <${process.env.GMAIL_USER}>`,
      to: 'rebeca07e.r@gmail.com',
      subject: `Nueva solicitud de estudio bíblico — ${nombre}`,
      html: `
        <div style="font-family: sans-serif; max-width: 500px;">
          <h2 style="margin-bottom: 24px;">Nueva solicitud de estudio bíblico</h2>
          <table style="border-collapse: collapse; width: 100%;">
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">Nombre</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${nombre}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">Teléfono</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${telefono}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">País</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${pais}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">Correo</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${correo}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold;">Modalidad</td><td style="padding: 8px 16px;">${modalidadTexto}</td></tr>
          </table>
          <p style="color: #999; margin-top: 24px; font-size: 13px;">Enviado desde el formulario de Selá.</p>
        </div>
      `,
    });

    // 2. Correo de confirmación para la persona
    await transporter.sendMail({
      from: `"Selá — Estudios Bíblicos" <${process.env.GMAIL_USER}>`,
      to: correo,
      subject: 'Recibimos tu solicitud de estudio bíblico',
      html: `
        <div style="font-family: sans-serif; max-width: 500px;">
          <h2>Hola ${nombre},</h2>
          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            Tus datos se registraron correctamente. Pronto alguien de nuestro equipo se comunicará contigo
            para acompañarte en tu estudio bíblico.
          </p>
          <p style="font-size: 16px; line-height: 1.6; color: #333;">
            Mientras tanto, te invitamos a explorar nuestro sitio y hablar con nuestro
            <strong>Asistente Bíblico</strong> si tienes alguna duda teológica.
          </p>
          <br>
          <p style="color: #999; font-size: 13px;">— Equipo Selá</p>
        </div>
      `,
    });

    return res.json({ ok: true });
  } catch (error) {
    console.error('Error en /estudio:', error);
    return res.status(500).json({ error: 'No se pudo enviar la solicitud.' });
  }
});

module.exports = router;
