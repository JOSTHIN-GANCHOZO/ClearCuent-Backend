import { obtenerBaseDatos } from '../config/baseDatos.js';
import { Egreso } from '../models/index.js';
import type { EditarEgresoEntrada } from '../schemas/egreso.schema.js';
import {
  verificarControlMutacion,
  type ContextoControlMutacion,
} from './controlOperaciones.service.js';

export class ErrorEgreso extends Error {
  constructor(public readonly codigo: 'registro_inexistente' | 'egreso_anulado') {
    super(codigo);
  }
}

export const serializarEgreso = (egreso: Egreso) => ({
  id: egreso.id,
  usuario_id: egreso.usuarioId,
  tipo: egreso.tipo,
  concepto: egreso.concepto,
  monto: Number(egreso.monto),
  fecha: egreso.fecha,
  estado: egreso.estado,
  motivo_anulacion: egreso.motivoAnulacion,
  creado_en: egreso.creadoEn.toISOString(),
  actualizado_en: egreso.actualizadoEn.toISOString(),
});

// RF-30 CA1-CA3/RN 5.6.7: edición online de un egreso vigente perteneciente al usuario.
export const editarEgreso = async (
  usuarioId: string,
  egresoId: string,
  cambios: EditarEgresoEntrada,
  contextoControl?: ContextoControlMutacion,
) =>
  obtenerBaseDatos().transaction(async (transaction) => {
    await verificarControlMutacion(usuarioId, contextoControl, transaction);
    const egreso = await Egreso.findOne({
      where: { id: egresoId, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!egreso) throw new ErrorEgreso('registro_inexistente');
    if (egreso.estado === 'anulado') throw new ErrorEgreso('egreso_anulado');

    const cambiosDefinidos = Object.fromEntries(
      Object.entries(cambios).filter(([, valor]) => valor !== undefined),
    );
    await egreso.update(cambiosDefinidos, { transaction });
    return serializarEgreso(egreso);
  });
