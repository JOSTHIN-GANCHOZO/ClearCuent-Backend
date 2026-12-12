import nodemailer, { type Transporter } from 'nodemailer';

import { obtenerConfiguracionCorreo } from '../config/entorno.js';

let transporte: Transporter | null = null;

const obtenerTransporte = (): { cliente: Transporter; remitente: string } => {
  const configuracion = obtenerConfiguracionCorreo();
  if (!transporte) {
    const seguro = configuracion.puerto === 465;
    transporte = nodemailer.createTransport({
      host: configuracion.host,
      port: configuracion.puerto,
      secure: seguro,
      // AM-48: 587 usa STARTTLS obligatorio; el resto de puertos también exige TLS 1.2 o superior.
      requireTLS: !seguro,
      tls: { minVersion: 'TLSv1.2' },
      auth: {
        user: configuracion.usuario,
        pass: configuracion.contrasena,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return { cliente: transporte, remitente: configuracion.remitente };
};

// AM-48/RF-01 CA6: solo se informa éxito después de que el servidor SMTP acepte el mensaje.
export const enviarCodigoVerificacion = async (correo: string, codigo: string): Promise<void> => {
  const { cliente, remitente } = obtenerTransporte();
  await cliente.sendMail({
    from: remitente,
    to: correo,
    subject: 'Tu código de verificación de ClearCuent',
    text: `Tu código de verificación es ${codigo}. Vence en 15 minutos. Si no solicitaste este código, ignora este mensaje.`,
    html: `<p>Tu código de verificación es <strong>${codigo}</strong>.</p><p>Vence en 15 minutos. Si no solicitaste este código, ignora este mensaje.</p>`,
  });
};

// RF-03 CA1: reutiliza el transporte, pero mantiene separado el propósito del mensaje.
export const enviarCodigoRecuperacion = async (correo: string, codigo: string): Promise<void> => {
  const { cliente, remitente } = obtenerTransporte();
  await cliente.sendMail({
    from: remitente,
    to: correo,
    subject: 'Recupera tu contraseña de ClearCuent',
    text: `Tu código de recuperación es ${codigo}. Vence en 15 minutos. Si no solicitaste este código, ignora este mensaje.`,
    html: `<p>Tu código de recuperación es <strong>${codigo}</strong>.</p><p>Vence en 15 minutos. Si no solicitaste este código, ignora este mensaje.</p>`,
  });
};

// RF-55 CA5: correo de confirmación de eliminación sin datos del negocio.
export const enviarConfirmacionEliminacionCuenta = async (correo: string): Promise<void> => {
  const { cliente, remitente } = obtenerTransporte();
  await cliente.sendMail({
    from: remitente,
    to: correo,
    subject: 'Tu cuenta de ClearCuent ha sido eliminada',
    text: 'Confirmamos que tu cuenta y los datos asociados han sido eliminados de ClearCuent.',
    html: '<p>Confirmamos que tu cuenta y los datos asociados han sido eliminados de ClearCuent.</p>',
  });
};
