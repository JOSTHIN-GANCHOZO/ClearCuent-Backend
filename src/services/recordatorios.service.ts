import { randomUUID } from 'node:crypto';

import { Cuota, Recordatorio } from '../models/index.js';

export class ErrorRecordatorio extends Error {
  constructor(public readonly codigo: 'registro_inexistente') {
    super(codigo);
  }
}

export const serializarRecordatorio = (recordatorio: Recordatorio) => ({
  id: recordatorio.id,
  usuario_id: recordatorio.usuarioId,
  cuota_id: recordatorio.cuotaId,
  fecha_envio: recordatorio.fechaEnvio.toISOString(),
  canal: recordatorio.canal,
  estado: recordatorio.estado,
  creado_en: recordatorio.creadoEn.toISOString(),
  actualizado_en: recordatorio.actualizadoEn.toISOString(),
});

// RF-42 CA3 / RF-43 CA1-CA4 / AM-46: registra «iniciado» solo con conexión, fuera de /sync.
export const registrarRecordatorioWhatsapp = async (usuarioId: string, cuotaId: string) => {
  const cuota = await Cuota.findOne({ where: { id: cuotaId, usuarioId } });
  if (!cuota) throw new ErrorRecordatorio('registro_inexistente');

  const ahora = new Date();
  const recordatorio = await Recordatorio.create({
    id: randomUUID(),
    usuarioId,
    cuotaId: cuota.id,
    fechaEnvio: ahora,
    canal: 'whatsapp',
    estado: 'iniciado',
    creadoEn: ahora,
    actualizadoEn: ahora,
  });
  return serializarRecordatorio(recordatorio);
};

// RF-43 CA2: consulta cronológica del historial de recordatorios de una cuota.
export const listarRecordatoriosPorCuota = async (usuarioId: string, cuotaId: string) => {
  const cuota = await Cuota.findOne({ where: { id: cuotaId, usuarioId } });
  if (!cuota) throw new ErrorRecordatorio('registro_inexistente');

  const filas = await Recordatorio.findAll({
    where: { usuarioId, cuotaId },
    order: [['fechaEnvio', 'DESC']],
  });
  return filas.map(serializarRecordatorio);
};
