import { randomUUID } from 'node:crypto';
import { UniqueConstraintError } from 'sequelize';

import { ConfigRecordatorio, Dispositivo } from '../models/index.js';
import type { ActualizarConfigRecordatoriosEntrada } from '../schemas/configRecordatorio.schema.js';
import { ErrorAuth } from './auth.service.js';

export const PLANTILLA_RECORDATORIO_DEFECTO =
  '*{negocio}*\n*Recordatorio de pago*\n\nHola *{cliente}*, te recordamos tu cuota #{cuota}:\n\n• *Monto:* {saldo}\n• *Vencimiento:* {fecha}\n\n*Cuentas para transferir:*\n{cuentas}\n\n¡Muchas gracias!';

const normalizarHora = (hora: string): string => (hora.length === 5 ? `${hora}:00` : hora);

export const serializarConfigRecordatorios = (config: ConfigRecordatorio) => ({
  id: config.id,
  usuario_id: config.usuarioId,
  dias_antes: config.diasAntes,
  aviso_dia_vencimiento: config.avisoDiaVencimiento,
  frecuencia_mora: config.frecuenciaMora,
  max_recordatorios: config.maxRecordatorios,
  hora_envio: config.horaEnvio.slice(0, 5),
  plantilla_mensaje: config.plantillaMensaje,
  creado_en: config.creadoEn.toISOString(),
  actualizado_en: config.actualizadoEn.toISOString(),
});

// RF-40 CA1-CA3: obtiene la configuración o la inicializa con los valores por defecto.
export const obtenerConfigRecordatorios = async (usuarioId: string) => {
  let config = await ConfigRecordatorio.findOne({ where: { usuarioId } });
  if (!config) {
    const ahora = new Date();
    config = await ConfigRecordatorio.create({
      id: randomUUID(),
      usuarioId,
      diasAntes: 3,
      avisoDiaVencimiento: true,
      frecuenciaMora: 3,
      maxRecordatorios: 5,
      horaEnvio: '09:00:00',
      plantillaMensaje: PLANTILLA_RECORDATORIO_DEFECTO,
      creadoEn: ahora,
      actualizadoEn: ahora,
    });
  }
  return serializarConfigRecordatorios(config);
};

// RF-40 CA1-CA4/RN 5.6.7: guarda la configuración online.
export const actualizarConfigRecordatorios = async (
  usuarioId: string,
  datos: ActualizarConfigRecordatoriosEntrada,
) => {
  let config = await ConfigRecordatorio.findOne({ where: { usuarioId } });
  const horaNormalizada = normalizarHora(datos.hora_envio);
  if (!config) {
    const ahora = new Date();
    config = await ConfigRecordatorio.create({
      id: randomUUID(),
      usuarioId,
      diasAntes: datos.dias_antes,
      avisoDiaVencimiento: datos.aviso_dia_vencimiento,
      frecuenciaMora: datos.frecuencia_mora,
      maxRecordatorios: datos.max_recordatorios,
      horaEnvio: horaNormalizada,
      plantillaMensaje: datos.plantilla_mensaje,
      creadoEn: ahora,
      actualizadoEn: ahora,
    });
  } else {
    await config.update({
      diasAntes: datos.dias_antes,
      avisoDiaVencimiento: datos.aviso_dia_vencimiento,
      frecuenciaMora: datos.frecuencia_mora,
      maxRecordatorios: datos.max_recordatorios,
      horaEnvio: horaNormalizada,
      plantillaMensaje: datos.plantilla_mensaje,
    });
  }
  return serializarConfigRecordatorios(config);
};

// RF-07 CA1: registra o actualiza el token Expo Push del dispositivo activo.
export const registrarTokenPushDispositivo = async (
  usuarioId: string,
  dispositivoId: string,
  tokenExpo: string | null,
): Promise<void> => {
  const dispositivo = await Dispositivo.findOne({
    where: { id: dispositivoId, usuarioId, revocadoEn: null },
  });
  if (!dispositivo) throw new ErrorAuth('sesion_revocada');
  try {
    await dispositivo.update({ tokenExpo });
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      throw new ErrorAuth('token_expo_en_uso');
    }
    throw error;
  }
};
