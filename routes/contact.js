// routes/contact.js
// Recibe solicitudes de estudio bíblico.
// Usa SendGrid (API por HTTPS) porque Render bloquea SMTP, y a diferencia de
// Resend sin dominio verificado, SendGrid con "Single Sender Verification"
// (verificar tu correo con un clic, sin necesitar dominio propio ni DNS)
// SÍ deja enviar a cualquier destinatario.
//
// 1. Envía un correo de notificación a rebeca07e.r@gmail.com
// 2. Envía un correo de confirmación a la persona que llenó el formulario

const express = require('express');
const sgMail = require('@sendgrid/mail');
const router = express.Router();

sgMail.setApiKey(process.env.SENDGRID_API_KEY);

// CAMBIA: debe ser EXACTAMENTE el correo que verificaste como "Single Sender" en SendGrid.
const REMITENTE = 'rebeca07e.r@gmail.com';

// Convierte lo que escribe la persona en texto seguro para meterlo en el HTML del
// correo (evita que alguien inyecte enlaces, imágenes o código).
function escapar(valor) {
  return String(valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const CORREO_VALIDO = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;

router.post('/estudio', async (req, res) => {
  try {
    const campos = ['nombre', 'telefono', 'pais', 'correo', 'modalidad'];
    const datos = {};
    for (const c of campos) {
      const v = req.body?.[c];
      if (typeof v !== 'string' || !v.trim()) {
        return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
      }
      datos[c] = v.trim();
    }
    if (datos.nombre.length > 100 || datos.telefono.length > 30 || datos.pais.length > 60 || datos.correo.length > 120) {
      return res.status(400).json({ error: 'Algún dato es demasiado largo.' });
    }
    if (!CORREO_VALIDO.test(datos.correo)) {
      return res.status(400).json({ error: 'El correo no es válido.' });
    }
    if (!['en-linea', 'presencial'].includes(datos.modalidad)) {
      return res.status(400).json({ error: 'Modalidad no válida.' });
    }

    const correo = datos.correo;
    const nombre = escapar(datos.nombre);
    const telefono = escapar(datos.telefono);
    const pais = escapar(datos.pais);
    const correoHtml = escapar(datos.correo);
    const modalidadTexto = datos.modalidad === 'en-linea' ? 'En línea' : 'Presencial';

    // 1. Correo de notificación para ti
    await sgMail.send({
      to: 'rebeca07e.r@gmail.com',
      from: REMITENTE,
      subject: `Nueva solicitud de estudio bíblico — ${datos.nombre.replace(/[\r\n]/g, ' ')}`,
      html: `
        <div style="font-family: sans-serif; max-width: 500px;">
          <h2 style="margin-bottom: 24px;">Nueva solicitud de estudio bíblico</h2>
          <table style="border-collapse: collapse; width: 100%;">
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">Nombre</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${nombre}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">Teléfono</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${telefono}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">País</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${pais}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold; border-bottom: 1px solid #eee;">Correo</td><td style="padding: 8px 16px; border-bottom: 1px solid #eee;">${correoHtml}</td></tr>
            <tr><td style="padding: 8px 16px; font-weight: bold;">Modalidad</td><td style="padding: 8px 16px;">${modalidadTexto}</td></tr>
          </table>
          <p style="color: #999; margin-top: 24px; font-size: 13px;">Enviado desde el formulario de Selá.</p>
        </div>
      `,
    });

    // 2. Correo de confirmación para la persona
    try {
      await sgMail.send({
        to: correo,
        from: REMITENTE,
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
    } catch (errConfirmacion) {
      console.error('No se pudo enviar la confirmación a la persona:', errConfirmacion?.response?.body || errConfirmacion);
      // No tumbamos la petición por esto: la notificación a ti ya se mandó.
    }

    return res.json({ ok: true });
  } catch (error) {
    console.error('Error en /estudio:', error?.response?.body || error);
    return res.status(500).json({ error: 'No se pudo enviar la solicitud.' });
  }
});

module.exports = router;
