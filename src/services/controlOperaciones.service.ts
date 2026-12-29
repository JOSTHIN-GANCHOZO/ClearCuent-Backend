import { createHash } from 'node:crypto';
import type { Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import {
  Abono,
  Cliente,
  ControlOperacion,
  ControlSolicitud,
  Dispositivo,
  Egreso,
  OperacionSync,
  Venta,
} from '../models/index.js';
import type { EstadoControl, TitularControl } from '../models/controlOperacion.model.js';
import type { TipoControlSolicitud } from '../models/controlSolicitud.model.js';

export type CodigoErrorControl =
  | 'control_requerido'
  | 'control_en_movil'
  | 'control_en_web'
  | 'control_en_traspaso'
  | 'control_otra_sesion'
  | 'control_version_obsoleta'
  | 'control_dispositivo_revocado'
  | 'control_recuperacion_pendiente'
  | 'version_incompatible'
  | 'conflicto_idempotencia'
  | 'transicion_invalida'
  | 'canal_no_autorizado';

export interface DetalleEstadoControl {
  estado: EstadoControl;
  titular: TitularControl;
  version: number;
  dispositivo_id: string | null;
  sesion_web_id: string | null;
  es_esta_sesion_web: boolean;
  solicitud_id: string | null;
  punto_corte_cursor: string | null;
  motivo_bloqueo: string | null;
  requiere_conciliacion: boolean;
  movil_compatible: boolean;
  ultima_sync_completa_en: string | null;
  actualizado_en: string;
}

export class ErrorControlOperaciones extends Error {
  public readonly estadoHttp: number;

  constructor(
    public readonly codigo: CodigoErrorControl,
    public readonly mensaje: string,
    public readonly estadoControl?: DetalleEstadoControl,
  ) {
    super(mensaje);
    this.estadoHttp = codigo === 'canal_no_autorizado' ? 403 : 409;
  }
}

const hashPayload = (datos: unknown): string =>
  createHash('sha256').update(JSON.stringify(datos)).digest('hex');

export const serializarControl = (
  control: ControlOperacion,
  sesionWebActualId?: string | null,
): DetalleEstadoControl => ({
  estado: control.estado,
  titular: control.titular,
  version: Number(control.version),
  dispositivo_id: control.dispositivoId ?? null,
  sesion_web_id: control.sesionWebId ?? null,
  es_esta_sesion_web: Boolean(
    sesionWebActualId && control.sesionWebId && control.sesionWebId === sesionWebActualId,
  ),
  solicitud_id: control.solicitudId ?? null,
  punto_corte_cursor: control.puntoCorteCursor ?? null,
  motivo_bloqueo: control.motivoBloqueo ?? null,
  requiere_conciliacion: Boolean(control.requiereConciliacion),
  movil_compatible: Boolean(control.movilCompatible),
  ultima_sync_completa_en: control.ultimaSyncCompletaEn
    ? new Date(control.ultimaSyncCompletaEn).toISOString()
    : null,
  actualizado_en: new Date(control.actualizadoEn).toISOString(),
});

export const asegurarControlOperacion = async (
  usuarioId: string,
  transaction: Transaction,
): Promise<ControlOperacion> => {
  const existente = await ControlOperacion.findByPk(usuarioId, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (existente) return existente;

  const [dispositivo, tieneSync, tieneVentas, tieneEgresos, tieneAbonos, tieneClientes] =
    await Promise.all([
      Dispositivo.findOne({
        where: { usuarioId },
        order: [['actualizadoEn', 'DESC']],
        transaction,
      }),
      OperacionSync.findOne({ attributes: ['idOperacion'], where: { usuarioId }, transaction }),
      Venta.findOne({ attributes: ['id'], where: { usuarioId }, transaction }),
      Egreso.findOne({ attributes: ['id'], where: { usuarioId }, transaction }),
      Abono.findOne({ attributes: ['id'], where: { usuarioId }, transaction }),
      Cliente.findOne({ attributes: ['id'], where: { usuarioId }, transaction }),
    ]);

  const tieneHistorial = Boolean(
    tieneSync || tieneVentas || tieneEgresos || tieneAbonos || tieneClientes,
  );
  const ahora = new Date();

  if (dispositivo) {
    return ControlOperacion.create(
      {
        usuarioId,
        estado: 'movil_activo',
        titular: 'movil',
        version: 1,
        dispositivoId: dispositivo.id,
        sesionWebId: null,
        solicitudId: null,
        puntoCorteCursor: null,
        motivoBloqueo: null,
        requiereConciliacion: false,
        movilCompatible: true,
        ultimaSyncCompletaEn: null,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
  }

  if (tieneHistorial) {
    return ControlOperacion.create(
      {
        usuarioId,
        estado: 'recuperacion_pendiente',
        titular: 'ninguno',
        version: 1,
        dispositivoId: null,
        sesionWebId: null,
        solicitudId: null,
        puntoCorteCursor: null,
        motivoBloqueo: 'historial_movil_desconocido',
        requiereConciliacion: true,
        movilCompatible: true,
        ultimaSyncCompletaEn: null,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
  }

  return ControlOperacion.create(
    {
      usuarioId,
      estado: 'web_activo',
      titular: 'web',
      version: 1,
      dispositivoId: null,
      sesionWebId: null,
      solicitudId: null,
      puntoCorteCursor: null,
      motivoBloqueo: null,
      requiereConciliacion: false,
      movilCompatible: true,
      ultimaSyncCompletaEn: null,
      creadoEn: ahora,
      actualizadoEn: ahora,
    },
    { transaction },
  );
};

const verificarIdempotencia = async (
  usuarioId: string,
  solicitudId: string,
  tipo: TipoControlSolicitud,
  payloadHash: string,
  transaction: Transaction,
): Promise<ControlSolicitud | null> => {
  const previa = await ControlSolicitud.findOne({
    where: { id: solicitudId, usuarioId },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!previa) return null;
  if (previa.tipo !== tipo || previa.payloadHash !== payloadHash) {
    throw new ErrorControlOperaciones(
      'conflicto_idempotencia',
      'El identificador de solicitud ya fue usado con parámetros diferentes',
    );
  }
  return previa;
};

export const obtenerEstadoControl = async (
  usuarioId: string,
  sesionWebId?: string | null,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    return serializarControl(control, sesionWebId);
  });

export const validarControlEscrituraWeb = async (
  usuarioId: string,
  sesionWebId: string,
  versionEsperada: number | undefined,
  transaction: Transaction,
): Promise<ControlOperacion> => {
  const control = await asegurarControlOperacion(usuarioId, transaction);
  const detalle = serializarControl(control, sesionWebId);

  if (control.estado === 'recuperacion_pendiente' || control.requiereConciliacion) {
    throw new ErrorControlOperaciones(
      'control_recuperacion_pendiente',
      'La cuenta requiere conciliación antes de registrar movimientos en la computadora',
      detalle,
    );
  }

  if (control.estado === 'cesion_en_curso' || control.estado === 'devolucion_en_curso') {
    throw new ErrorControlOperaciones(
      'control_en_traspaso',
      'Hay una transferencia de control en curso. Espera a que termine antes de guardar',
      detalle,
    );
  }

  if (control.titular !== 'web' || control.estado !== 'web_activo') {
    throw new ErrorControlOperaciones(
      'control_en_movil',
      'Tu celular tiene el control. Conéctalo y sincroniza para operar desde esta computadora',
      detalle,
    );
  }

  if (!control.sesionWebId) {
    control.sesionWebId = sesionWebId;
    await control.save({ transaction });
  } else if (control.sesionWebId !== sesionWebId) {
    throw new ErrorControlOperaciones(
      'control_otra_sesion',
      'Otra sesión web tiene el control operativo en este momento',
      detalle,
    );
  }

  if (versionEsperada !== undefined && versionEsperada !== Number(control.version)) {
    throw new ErrorControlOperaciones(
      'control_version_obsoleta',
      'Tu permiso anterior expiró porque el control cambió de estado. Actualiza la vista',
      detalle,
    );
  }

  return control;
};

export const validarControlOperacionMovil = async (
  usuarioId: string,
  dispositivoId: string,
  opciones: { esPreCorteCesion?: boolean } = {},
  transaction: Transaction,
): Promise<ControlOperacion> => {
  const control = await asegurarControlOperacion(usuarioId, transaction);
  const detalle = serializarControl(control, null);

  if (control.dispositivoId && control.dispositivoId !== dispositivoId) {
    throw new ErrorControlOperaciones(
      'control_dispositivo_revocado',
      'Este celular fue reemplazado o revocado. Concilia tus movimientos antes de operar',
      detalle,
    );
  }

  if (control.estado === 'recuperacion_pendiente') {
    throw new ErrorControlOperaciones(
      'control_recuperacion_pendiente',
      'El control está en revisión y requiere conciliación',
      detalle,
    );
  }

  if (control.estado === 'cesion_en_curso' && opciones.esPreCorteCesion) {
    return control;
  }

  if (control.titular !== 'movil' || control.estado !== 'movil_activo') {
    throw new ErrorControlOperaciones(
      control.titular === 'web' ? 'control_en_web' : 'control_en_traspaso',
      'Estás operando desde la computadora. Para registrar movimientos aquí, recupera el control',
      detalle,
    );
  }

  if (!control.dispositivoId) {
    control.dispositivoId = dispositivoId;
    await control.save({ transaction });
  }

  return control;
};

export const solicitarControlWeb = async (
  usuarioId: string,
  sesionWebId: string,
  solicitudId: string,
  versionEsperada?: number,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const hash = hashPayload({ accion: 'solicitar_web', sesionWebId });
    const previa = await verificarIdempotencia(usuarioId, solicitudId, 'movil_a_web', hash, transaction);
    if (previa?.respuestaJson) {
      return previa.respuestaJson as unknown as DetalleEstadoControl;
    }

    const control = await asegurarControlOperacion(usuarioId, transaction);
    const detalle = serializarControl(control, sesionWebId);

    if (!control.movilCompatible) {
      throw new ErrorControlOperaciones(
        'version_incompatible',
        'La aplicación móvil vinculada no es compatible con la transferencia de control. Actualízala primero',
        detalle,
      );
    }

    if (versionEsperada !== undefined && versionEsperada !== Number(control.version)) {
      throw new ErrorControlOperaciones(
        'control_version_obsoleta',
        'El estado del control cambió. Actualiza la vista antes de solicitarlo',
        detalle,
      );
    }

    if (control.estado === 'web_activo') {
      if (!control.sesionWebId || control.sesionWebId === sesionWebId) {
        control.sesionWebId = sesionWebId;
        await control.save({ transaction });
        return serializarControl(control, sesionWebId);
      }
      throw new ErrorControlOperaciones(
        'control_otra_sesion',
        'Otra sesión web ya tiene el control activo',
        detalle,
      );
    }

    if (control.estado === 'solicitud_web_pendiente') {
      if (control.sesionWebId === sesionWebId) {
        return detalle;
      }
      throw new ErrorControlOperaciones(
        'control_otra_sesion',
        'Ya existe una solicitud pendiente desde otra sesión web',
        detalle,
      );
    }

    if (control.estado !== 'movil_activo') {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'No es posible solicitar el control en el estado actual',
        detalle,
      );
    }

    const ahora = new Date();
    control.estado = 'solicitud_web_pendiente';
    control.sesionWebId = sesionWebId;
    control.solicitudId = solicitudId;
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    const respuesta = serializarControl(control, sesionWebId);
    await ControlSolicitud.create(
      {
        id: solicitudId,
        usuarioId,
        tipo: 'movil_a_web',
        estado: 'pendiente',
        sesionWebId,
        dispositivoId: control.dispositivoId ?? null,
        payloadHash: hash,
        versionResultante: Number(control.version),
        respuestaJson: respuesta as unknown as Record<string, unknown>,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
    return respuesta;
  });

export const responderSolicitudMovil = async (
  usuarioId: string,
  dispositivoId: string,
  solicitudId: string,
  accion: 'aceptar' | 'rechazar',
  ultimaSyncEn?: string,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    const detalle = serializarControl(control, null);

    if (control.dispositivoId && control.dispositivoId !== dispositivoId) {
      throw new ErrorControlOperaciones(
        'control_dispositivo_revocado',
        'Este dispositivo ya no es el titular vinculado',
        detalle,
      );
    }

    const solicitud = await ControlSolicitud.findOne({
      where: { id: solicitudId, usuarioId, tipo: 'movil_a_web' },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!solicitud) {
      throw new ErrorControlOperaciones('transicion_invalida', 'La solicitud no existe', detalle);
    }

    // Reintento idempotente si ya fue aceptada/rechazada/confirmada con la misma acción.
    if (
      (accion === 'aceptar' &&
        (solicitud.estado === 'aceptada' || solicitud.estado === 'confirmada')) ||
      (accion === 'rechazar' && solicitud.estado === 'rechazada')
    ) {
      return serializarControl(control, null);
    }

    if (control.estado !== 'solicitud_web_pendiente' || control.solicitudId !== solicitudId) {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'La solicitud ya no está pendiente',
        detalle,
      );
    }

    const ahora = new Date();
    if (ultimaSyncEn) {
      control.ultimaSyncCompletaEn = new Date(ultimaSyncEn);
    }

    if (accion === 'rechazar') {
      control.estado = 'movil_activo';
      control.titular = 'movil';
      control.sesionWebId = null;
      control.solicitudId = null;
      control.version = Number(control.version) + 1;
      control.actualizadoEn = ahora;
      await control.save({ transaction });

      solicitud.estado = 'rechazada';
      solicitud.versionResultante = Number(control.version);
      solicitud.respuestaJson = serializarControl(control, null) as unknown as Record<string, unknown>;
      solicitud.actualizadoEn = ahora;
      await solicitud.save({ transaction });
      return serializarControl(control, null);
    }

    control.estado = 'cesion_en_curso';
    control.titular = 'ninguno';
    control.motivoBloqueo = 'solicitud_web';
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    const respuesta = serializarControl(control, null);
    solicitud.estado = 'aceptada';
    solicitud.dispositivoId = dispositivoId;
    solicitud.versionResultante = Number(control.version);
    solicitud.respuestaJson = respuesta as unknown as Record<string, unknown>;
    solicitud.actualizadoEn = ahora;
    await solicitud.save({ transaction });
    return respuesta;
  });

export const confirmarTraspasoWeb = async (
  usuarioId: string,
  origenCanal: 'WEB' | 'MOVIL',
  actorId: string,
  solicitudId: string,
  ultimaSyncEn?: string,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    const sesionActual = origenCanal === 'WEB' ? actorId : null;
    const detalle = serializarControl(control, sesionActual);

    const solicitud = await ControlSolicitud.findOne({
      where: { id: solicitudId, usuarioId, tipo: 'movil_a_web' },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!solicitud) {
      throw new ErrorControlOperaciones('transicion_invalida', 'Solicitud inexistente', detalle);
    }

    if (solicitud.estado === 'confirmada' && control.estado === 'web_activo') {
      return serializarControl(control, sesionActual);
    }

    if (control.estado !== 'cesion_en_curso' || control.solicitudId !== solicitudId) {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'El traspaso no está listo para confirmarse',
        detalle,
      );
    }

    if (origenCanal === 'MOVIL' && control.dispositivoId && control.dispositivoId !== actorId) {
      throw new ErrorControlOperaciones('control_dispositivo_revocado', 'Dispositivo no autorizado', detalle);
    }
    if (origenCanal === 'WEB' && control.sesionWebId !== actorId) {
      throw new ErrorControlOperaciones('control_otra_sesion', 'Sesión web no autorizada', detalle);
    }

    const ahora = new Date();
    control.estado = 'web_activo';
    control.titular = 'web';
    control.motivoBloqueo = 'operando_en_web';
    control.requiereConciliacion = false;
    if (ultimaSyncEn) {
      control.ultimaSyncCompletaEn = new Date(ultimaSyncEn);
    } else {
      control.ultimaSyncCompletaEn = ahora;
    }
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    const respuesta = serializarControl(control, sesionActual);
    solicitud.estado = 'confirmada';
    solicitud.versionResultante = Number(control.version);
    solicitud.respuestaJson = respuesta as unknown as Record<string, unknown>;
    solicitud.actualizadoEn = ahora;
    await solicitud.save({ transaction });
    return respuesta;
  });

export const cancelarSolicitudControl = async (
  usuarioId: string,
  origenCanal: 'WEB' | 'MOVIL',
  actorId: string,
  solicitudId: string,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    const sesionActual = origenCanal === 'WEB' ? actorId : null;
    const detalle = serializarControl(control, sesionActual);

    const solicitud = await ControlSolicitud.findOne({
      where: { id: solicitudId, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!solicitud) {
      throw new ErrorControlOperaciones('transicion_invalida', 'Solicitud inexistente', detalle);
    }

    if (solicitud.estado === 'cancelada') {
      return serializarControl(control, sesionActual);
    }

    if (
      solicitud.estado === 'confirmada' ||
      control.estado === 'web_activo' ||
      control.estado === 'movil_activo'
    ) {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'No se puede cancelar un traspaso ya confirmado',
        detalle,
      );
    }

    const ahora = new Date();
    if (solicitud.tipo === 'movil_a_web') {
      control.estado = 'movil_activo';
      control.titular = 'movil';
      control.sesionWebId = null;
      control.motivoBloqueo = null;
    } else if (solicitud.tipo === 'web_a_movil') {
      control.estado = 'web_activo';
      control.titular = 'web';
      control.motivoBloqueo = 'operando_en_web';
    }
    control.solicitudId = null;
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    const respuesta = serializarControl(control, sesionActual);
    solicitud.estado = 'cancelada';
    solicitud.versionResultante = Number(control.version);
    solicitud.respuestaJson = respuesta as unknown as Record<string, unknown>;
    solicitud.actualizadoEn = ahora;
    await solicitud.save({ transaction });
    return respuesta;
  });

export const devolverControlAMovil = async (
  usuarioId: string,
  origenCanal: 'WEB' | 'MOVIL',
  actorId: string,
  solicitudId: string,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const hash = hashPayload({ accion: 'devolver_movil' });
    const previa = await verificarIdempotencia(usuarioId, solicitudId, 'web_a_movil', hash, transaction);
    if (previa?.respuestaJson) {
      return previa.respuestaJson as unknown as DetalleEstadoControl;
    }

    const control = await asegurarControlOperacion(usuarioId, transaction);
    const sesionActual = origenCanal === 'WEB' ? actorId : null;
    const detalle = serializarControl(control, sesionActual);

    if (origenCanal === 'MOVIL' && control.dispositivoId && control.dispositivoId !== actorId) {
      throw new ErrorControlOperaciones(
        'control_dispositivo_revocado',
        'Este celular fue revocado. Usa recuperación o inicia sesión nuevamente',
        detalle,
      );
    }

    if (control.estado === 'devolucion_en_curso') {
      return detalle;
    }

    if (control.estado !== 'web_activo') {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'El control no está en la web actualmente',
        detalle,
      );
    }

    const ahora = new Date();
    control.estado = 'devolucion_en_curso';
    control.titular = 'ninguno';
    control.solicitudId = solicitudId;
    control.puntoCorteCursor = ahora.toISOString();
    control.motivoBloqueo = 'devolucion_a_movil';
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    const respuesta = serializarControl(control, sesionActual);
    await ControlSolicitud.create(
      {
        id: solicitudId,
        usuarioId,
        tipo: 'web_a_movil',
        estado: 'pendiente',
        sesionWebId: control.sesionWebId ?? null,
        dispositivoId: control.dispositivoId ?? null,
        payloadHash: hash,
        versionResultante: Number(control.version),
        respuestaJson: respuesta as unknown as Record<string, unknown>,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
    return respuesta;
  });

export const confirmarControlMovil = async (
  usuarioId: string,
  dispositivoId: string,
  solicitudId?: string,
  cursorAlcanzado?: string | null,
  ultimaSyncEn?: string,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    const detalle = serializarControl(control, null);

    if (control.dispositivoId && control.dispositivoId !== dispositivoId) {
      throw new ErrorControlOperaciones(
        'control_dispositivo_revocado',
        'Este dispositivo fue revocado. No puede retomar el control automáticamente',
        detalle,
      );
    }

    if (control.estado === 'movil_activo' && control.dispositivoId === dispositivoId) {
      return detalle;
    }

    // Si estaba en web_activo sin dispositivo vinculado (alta inicial web), pasa por devolución/conciliación directa.
    const esVinculacionInicial = control.estado === 'web_activo' && !control.dispositivoId;
    if (control.estado !== 'devolucion_en_curso' && !esVinculacionInicial) {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'Debes iniciar la devolución del control antes de activarlo en el celular',
        detalle,
      );
    }

    if (
      control.puntoCorteCursor &&
      cursorAlcanzado &&
      new Date(cursorAlcanzado).getTime() < new Date(control.puntoCorteCursor).getTime()
    ) {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'Aún faltan cambios por descargar desde la computadora antes de habilitar el celular',
        detalle,
      );
    }

    const ahora = new Date();
    control.estado = 'movil_activo';
    control.titular = 'movil';
    control.dispositivoId = dispositivoId;
    control.sesionWebId = null;
    control.solicitudId = null;
    control.puntoCorteCursor = null;
    control.motivoBloqueo = null;
    control.requiereConciliacion = false;
    control.ultimaSyncCompletaEn = ultimaSyncEn ? new Date(ultimaSyncEn) : ahora;
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    const targetSolicitudId = solicitudId ?? detalle.solicitud_id;
    if (targetSolicitudId) {
      await ControlSolicitud.update(
        {
          estado: 'confirmada',
          dispositivoId,
          versionResultante: Number(control.version),
          respuestaJson: serializarControl(control, null) as unknown as Record<string, unknown>,
          actualizadoEn: ahora,
        },
        { where: { id: targetSolicitudId, usuarioId }, transaction },
      );
    }

    return serializarControl(control, null);
  });

export const recuperarControlWeb = async (
  usuarioId: string,
  sesionWebId: string,
  solicitudId: string,
  accion: 'recuperar' | 'conciliar',
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const hash = hashPayload({ accion: 'recuperar_web', tipo: accion, sesionWebId });
    const previa = await verificarIdempotencia(
      usuarioId,
      solicitudId,
      'recuperacion_web',
      hash,
      transaction,
    );
    if (previa?.respuestaJson) {
      return previa.respuestaJson as unknown as DetalleEstadoControl;
    }

    const control = await asegurarControlOperacion(usuarioId, transaction);
    const ahora = new Date();

    // Si existía un dispositivo previo y se recupera desde web por pérdida/cambio, se desvincula el permiso anterior.
    control.estado = 'web_activo';
    control.titular = 'web';
    control.sesionWebId = sesionWebId;
    control.dispositivoId = null;
    control.solicitudId = null;
    control.puntoCorteCursor = null;
    control.motivoBloqueo = accion === 'conciliar' ? null : 'recuperacion_desde_web';
    control.requiereConciliacion = false;
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    const respuesta = serializarControl(control, sesionActualOrNull(sesionWebId));
    await ControlSolicitud.create(
      {
        id: solicitudId,
        usuarioId,
        tipo: 'recuperacion_web',
        estado: 'confirmada',
        sesionWebId,
        dispositivoId: null,
        payloadHash: hash,
        versionResultante: Number(control.version),
        respuestaJson: respuesta as unknown as Record<string, unknown>,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );

    return respuesta;
  });

const sesionActualOrNull = (id: string | null | undefined): string | null => id ?? null;

export interface ContextoControlMutacion {
  origenCanal: 'WEB' | 'MOVIL';
  actorId: string;
  versionEsperada?: number | undefined;
}

export const verificarControlMutacion = async (
  usuarioId: string,
  contexto: ContextoControlMutacion | undefined,
  transaction: Transaction,
): Promise<void> => {
  if (!contexto) return;
  if (contexto.origenCanal === 'WEB') {
    await validarControlEscrituraWeb(
      usuarioId,
      contexto.actorId,
      contexto.versionEsperada,
      transaction,
    );
  } else {
    await validarControlOperacionMovil(usuarioId, contexto.actorId, {}, transaction);
  }
};

export const registrarCompatibilidadMovil = async (
  usuarioId: string,
  dispositivoId: string,
  compatible: boolean,
): Promise<DetalleEstadoControl> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    if (control.dispositivoId && control.dispositivoId !== dispositivoId) {
      throw new ErrorControlOperaciones(
        'control_dispositivo_revocado',
        'Dispositivo no autorizado',
        serializarControl(control, null),
      );
    }
    control.movilCompatible = compatible;
    if (!compatible && control.estado === 'solicitud_web_pendiente') {
      control.estado = 'movil_activo';
      control.titular = 'movil';
      control.sesionWebId = null;
      control.solicitudId = null;
      control.version = Number(control.version) + 1;
    }
    await control.save({ transaction });
    return serializarControl(control, null);
  });
