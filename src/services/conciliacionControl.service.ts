import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import {
  Abono,
  AbonoCuota,
  Cliente,
  ConciliacionControl,
  ConciliacionMovimiento,
  Cuota,
  OperacionSync,
  Usuario,
  Venta,
} from '../models/index.js';
import { registrarEventoAuditoriaSeguro } from './auditoria.service.js';
import {
  asegurarControlOperacion,
  ErrorControlOperaciones,
  serializarControl,
} from './controlOperaciones.service.js';
import {
  fechaActualEnZona,
  generarCodigoComprobanteDefinitivo,
} from './sync.service.js';
import { ErrorWebAuth, verificarCredencialReautenticacion } from './webAuth.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface EntradaMovimientoConciliacion {
  tipo_registro: 'abono' | 'venta' | 'egreso';
  referencia_origen?: string | null | undefined;
  cliente_id?: string | null | undefined;
  venta_id?: string | null | undefined;
  monto_centavos: number;
  fecha_operacion: string;
  metodo_pago: 'efectivo' | 'transferencia';
  observacion?: string | null | undefined;
}

export interface EntradaResolverMovimiento {
  accion: 'vincular_existente' | 'registrar_nuevo' | 'mantener_separado' | 'descartar';
  entidad_vinculada_id?: string | undefined;
  venta_id?: string | undefined;
  metodo_pago?: 'efectivo' | 'transferencia' | undefined;
  observacion?: string | undefined;
}

export interface EntradaCerrarConciliacion {
  tipo_cierre: 'telefono_recuperado' | 'telefono_irrecuperable';
  fundamento: string;
  version_esperada?: number | undefined;
}

export interface DetalleMovimientoConciliacion {
  id: string;
  conciliacion_id: string;
  origen: 'telefono_recuperado' | 'evidencia_manual';
  clasificacion: 'confirmado' | 'ausente' | 'ambiguo' | 'contradictorio';
  decision: 'pendiente' | 'enlazado_existente' | 'registrado_nuevo' | 'descartado';
  estado_resolucion: 'pendiente' | 'enlazado_existente' | 'registrado_nuevo' | 'descartado';
  tipo_registro: string;
  referencia_origen: string | null;
  entidad_vinculada_id: string | null;
  cliente_id: string | null;
  venta_id: string | null;
  monto_centavos: number;
  fecha_operacion: string;
  metodo_pago: 'efectivo' | 'transferencia';
  observacion: string | null;
  datos_json: Record<string, unknown>;
  resuelto_en: string | null;
  creado_en: string;
}

export interface DetalleConciliacionControl {
  id: string;
  solicitud_id: string;
  estado: 'abierta' | 'cerrada';
  dispositivo_revocado_id: string | null;
  sesion_web_id: string;
  version_anterior: number;
  version_nueva: number;
  ultimo_saldo_confirmado_en: string | null;
  motivo: string;
  tipo_cierre: 'telefono_recuperado' | 'telefono_irrecuperable' | null;
  fundamento_cierre: string | null;
  iniciado_en: string;
  cerrado_en: string | null;
  reabierto_en: string | null;
  resumen: {
    total: number;
    pendientes: number;
    confirmados: number;
    ausentes: number;
    ambiguos: number;
    contradictorios: number;
  };
  movimientos: DetalleMovimientoConciliacion[];
}

const serializarMovimiento = (m: ConciliacionMovimiento): DetalleMovimientoConciliacion => ({
  id: m.id,
  conciliacion_id: m.conciliacionId,
  origen: m.origen,
  clasificacion: m.clasificacion,
  decision: String(m.decision) as DetalleMovimientoConciliacion['decision'],
  estado_resolucion: String(m.decision) as DetalleMovimientoConciliacion['decision'],
  tipo_registro: m.tipo,
  referencia_origen: m.idOperacionOrigen ?? null,
  entidad_vinculada_id: m.abonoRelacionadoId ?? null,
  cliente_id: m.clienteId ?? null,
  venta_id: m.ventaId ?? null,
  monto_centavos: Number(m.monto),
  fecha_operacion: m.fechaNegocio,
  metodo_pago: ((m.metodoPago as 'efectivo' | 'transferencia' | null) ?? 'efectivo'),
  observacion: m.nota ?? null,
  datos_json: m.datosJson ?? {},
  resuelto_en: m.resueltoEn ? new Date(m.resueltoEn).toISOString() : null,
  creado_en: new Date(m.creadoEn).toISOString(),
});

const serializarConciliacion = (
  c: ConciliacionControl | null,
  movimientos: ConciliacionMovimiento[],
): DetalleConciliacionControl | null => {
  if (!c) return null;
  const items = movimientos.map(serializarMovimiento);
  const pendientes = items.filter((i) => i.decision === 'pendiente').length;
  return {
    id: c.id,
    solicitud_id: c.solicitudId,
    estado: String(c.estado) as 'abierta' | 'cerrada',
    dispositivo_revocado_id: c.dispositivoRevocadoId ?? null,
    sesion_web_id: c.sesionWebId,
    version_anterior: Number(c.versionAnterior),
    version_nueva: Number(c.versionNueva),
    ultimo_saldo_confirmado_en: c.ultimoSaldoConfirmadoEn
      ? new Date(c.ultimoSaldoConfirmadoEn).toISOString()
      : null,
    motivo: c.motivo,
    tipo_cierre: c.tipoCierre ?? null,
    fundamento_cierre: c.fundamentoCierre ?? null,
    iniciado_en: new Date(c.creadoEn).toISOString(),
    cerrado_en: c.cerradoEn ? new Date(c.cerradoEn).toISOString() : null,
    reabierto_en: c.reabiertoEn ? new Date(c.reabiertoEn).toISOString() : null,
    resumen: {
      total: items.length,
      pendientes,
      confirmados: items.filter((i) => i.clasificacion === 'confirmado').length,
      ausentes: items.filter((i) => i.clasificacion === 'ausente').length,
      ambiguos: items.filter((i) => i.clasificacion === 'ambiguo').length,
      contradictorios: items.filter((i) => i.clasificacion === 'contradictorio').length,
    },
    movimientos: items,
  };
};

export interface DetalleConciliacionActual {
  control: ReturnType<typeof serializarControl>;
  conciliacion: ReturnType<typeof serializarConciliacion>;
  abonos_confirmados: {
    id: string;
    venta_id: string;
    cliente_id: string | null;
    cliente_nombre: string;
    monto_centavos: number;
    fecha: string;
    metodo_pago: string;
    codigo_comprobante: string | null;
    revisar: boolean;
  }[];
}

export const obtenerConciliacionActual = async (
  usuarioId: string,
  sesionWebId?: string | null,
  transaction?: Transaction,
): Promise<DetalleConciliacionActual> => {
  const ejecutar = async (t: Transaction): Promise<DetalleConciliacionActual> => {
    const control = await asegurarControlOperacion(usuarioId, t);
    const ultima = await ConciliacionControl.findOne({
      where: { usuarioId },
      order: [['creadoEn', 'DESC']],
      transaction: t,
    });
    const movimientos = ultima
      ? await ConciliacionMovimiento.findAll({
          where: { conciliacionId: ultima.id, usuarioId },
          order: [['creadoEn', 'ASC']],
          transaction: t,
        })
      : [];

    const abonosRecientes = await Abono.findAll({
      where: { usuarioId, estado: 'vigente' },
      order: [['creadoEn', 'DESC']],
      limit: 50,
      transaction: t,
    });
    const ventaIds = [...new Set(abonosRecientes.map((a) => a.ventaId))];
    const ventas = ventaIds.length
      ? await Venta.findAll({
          where: { id: ventaIds, usuarioId },
          attributes: ['id', 'clienteId', 'total', 'estado'],
          transaction: t,
        })
      : [];
    const ventaPorId = new Map(ventas.map((v) => [v.id, v]));
    const clienteIds = [
      ...new Set(ventas.map((v) => v.clienteId).filter((id): id is string => Boolean(id))),
    ];
    const clientes = clienteIds.length
      ? await Cliente.findAll({
          where: { id: clienteIds, usuarioId },
          attributes: ['id', 'nombre'],
          transaction: t,
        })
      : [];
    const clientePorId = new Map(clientes.map((c) => [c.id, c]));

    return {
      control: serializarControl(control, sesionWebId ?? null),
      conciliacion: serializarConciliacion(ultima, movimientos),
      abonos_confirmados: abonosRecientes.map((a) => {
        const venta = ventaPorId.get(a.ventaId);
        const cliente = venta?.clienteId ? clientePorId.get(venta.clienteId) : undefined;
        return {
          id: a.id,
          venta_id: a.ventaId,
          cliente_id: venta?.clienteId ?? null,
          cliente_nombre: cliente?.nombre ?? 'Sin cliente',
          monto_centavos: Number(a.monto),
          fecha: a.fecha,
          metodo_pago: a.metodoPago,
          codigo_comprobante: a.codigoComprobante ?? null,
          revisar: Boolean(a.revisar),
        };
      }),
    };
  };
  if (transaction) return ejecutar(transaction);
  return obtenerBaseDatos().transaction(ejecutar);
};

export const importarMovimientosConciliacion = async (
  usuarioId: string,
  sesionWebId: string,
  movimientos: EntradaMovimientoConciliacion[],
): Promise<DetalleConciliacionActual> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    let conciliacion = await ConciliacionControl.findOne({
      where: { usuarioId, estado: 'abierta' },
      order: [['creadoEn', 'DESC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    const ahora = new Date();
    if (!conciliacion) {
      if (!control.requiereConciliacion) {
        throw new ErrorControlOperaciones(
          'transicion_invalida',
          'No hay una conciliación abierta para importar movimientos',
          serializarControl(control, sesionWebId),
        );
      }
      conciliacion = await ConciliacionControl.create(
        {
          id: randomUUID(),
          usuarioId,
          solicitudId: randomUUID(),
          sesionWebId,
          dispositivoRevocadoId: control.dispositivoId ?? null,
          motivo: (control.motivoBloqueo ?? 'recuperacion_emergencia_web').slice(0, 64),
          estado: 'abierta',
          tipoCierre: null,
          fundamentoCierre: null,
          versionAnterior: Number(control.version),
          versionNueva: Number(control.version),
          ultimoSaldoConfirmadoEn: control.ultimaSyncCompletaEn ?? null,
          creadoEn: ahora,
          cerradoEn: null,
          reabiertoEn: null,
          actualizadoEn: ahora,
        },
        { transaction },
      );
    }

    for (const item of movimientos) {
      let clasificacion: 'confirmado' | 'ausente' | 'ambiguo' | 'contradictorio' = 'ausente';
      let decision: 'pendiente' | 'enlazado_existente' | 'registrado_nuevo' | 'descartado' = 'pendiente';
      let abonoRelacionadoId: string | null = null;
      let nota = item.observacion ?? null;
      let idOperacionOrigen: string | null = null;

      if (item.referencia_origen && UUID_REGEX.test(item.referencia_origen)) {
        idOperacionOrigen = item.referencia_origen;
        const yaImportado = await ConciliacionMovimiento.findOne({
          where: { conciliacionId: conciliacion.id, usuarioId, idOperacionOrigen },
          transaction,
        });
        if (yaImportado) {
          continue;
        }
        const op = await OperacionSync.findOne({
          where: { idOperacion: item.referencia_origen, usuarioId },
          transaction,
        });
        if (op && op.resultado === 'aceptada') {
          clasificacion = 'confirmado';
          decision = 'enlazado_existente';
          abonoRelacionadoId = op.entidadId;
          nota = nota ?? 'Confirmado en el historial de sincronización del servidor';
        }
      }

      if (clasificacion === 'ausente' && item.venta_id) {
        const venta = await Venta.findOne({
          where: { id: item.venta_id, usuarioId },
          transaction,
        });
        if (venta) {
          const abonosVenta = await Abono.findAll({
            where: { ventaId: venta.id, usuarioId, estado: 'vigente' },
            transaction,
          });
          const totalPagado = abonosVenta.reduce((acc, a) => acc + Number(a.monto), 0);
          const saldo = Math.max(0, Number(venta.total) - totalPagado);
          const candidatoSimilar = abonosVenta.find(
            (a) =>
              Number(a.monto) === item.monto_centavos &&
              a.fecha === item.fecha_operacion,
          );
          if (
            venta.estado === 'anulada' ||
            (item.tipo_registro === 'abono' && item.monto_centavos > saldo)
          ) {
            clasificacion = 'contradictorio';
            decision = 'pendiente';
            nota =
              nota ??
              (venta.estado === 'anulada'
                ? 'La venta asociada figura anulada en el servidor'
                : 'El monto supera el saldo pendiente actual de la venta');
          } else if (candidatoSimilar) {
            clasificacion = 'ambiguo';
            decision = 'pendiente';
            abonoRelacionadoId = candidatoSimilar.id;
            nota =
              nota ??
              'Existe un abono con el mismo monto y fecha; confirma si es duplicado o un cobro separado';
          }
        }
      }

      await ConciliacionMovimiento.create(
        {
          id: randomUUID(),
          conciliacionId: conciliacion.id,
          usuarioId,
          origen: idOperacionOrigen ? 'telefono_recuperado' : 'evidencia_manual',
          idOperacionOrigen,
          tipo: item.tipo_registro,
          ventaId: item.venta_id ?? null,
          clienteId: item.cliente_id ?? null,
          monto: item.monto_centavos,
          fechaNegocio: item.fecha_operacion,
          metodoPago: item.metodo_pago,
          clasificacion,
          decision,
          abonoRelacionadoId,
          nota,
          datosJson: item.referencia_origen ? { referencia_origen: item.referencia_origen } : {},
          creadoEn: ahora,
          resueltoEn: decision === 'enlazado_existente' ? ahora : null,
        },
        { transaction },
      );
    }

    return obtenerConciliacionActual(usuarioId, sesionWebId, transaction);
  });





const registrarAbonoDesdeConciliacion = async (
  usuarioId: string,
  ventaId: string,
  monto: number,
  fecha: string,
  metodoPago: 'efectivo' | 'transferencia',
  referencia: string | null,
  transaction: Transaction,
): Promise<Abono> => {
  const venta = await Venta.findOne({
    where: { id: ventaId, usuarioId },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!venta || venta.modalidad !== 'credito' || venta.estado === 'anulada') {
    throw new ErrorControlOperaciones(
      'transicion_invalida',
      'La venta no está disponible o no admite abonos',
    );
  }

  const cuotas = await Cuota.findAll({
    where: { ventaId: venta.id, usuarioId },
    order: [
      ['numero', 'ASC'],
      ['id', 'ASC'],
    ],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const abonosVigentes = await Abono.findAll({
    where: { ventaId: venta.id, usuarioId, estado: 'vigente' },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  const totalPagado = abonosVigentes.reduce((acc, a) => acc + Number(a.monto), 0);
  const saldo = Math.max(0, Number(venta.total) - totalPagado);
  if (saldo === 0) {
    throw new ErrorControlOperaciones(
      'transicion_invalida',
      'La venta ya no tiene saldo pendiente',
    );
  }

  const revisar = monto > saldo;
  const ahora = new Date();
  const codigoComprobante = await generarCodigoComprobanteDefinitivo(usuarioId, transaction);
  const abono = await Abono.create(
    {
      id: randomUUID(),
      usuarioId,
      ventaId: venta.id,
      monto,
      fecha,
      metodoPago,
      referencia,
      tipo: 'abono',
      revisar,
      codigoComprobante,
      codigoProvisional: null,
      estado: 'vigente',
      creadoEn: ahora,
      actualizadoEn: ahora,
    },
    { transaction },
  );

  let restante = Math.min(monto, saldo);
  for (const cuota of cuotas) {
    const pendiente = Number(cuota.monto) - Number(cuota.montoPagado);
    if (pendiente <= 0 || restante <= 0) continue;
    const montoAplicado = Math.min(pendiente, restante);
    await AbonoCuota.create(
      {
        id: randomUUID(),
        usuarioId,
        ventaId: venta.id,
        abonoId: abono.id,
        cuotaId: cuota.id,
        montoAplicado,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
    cuota.montoPagado = Number(cuota.montoPagado) + montoAplicado;
    restante -= montoAplicado;
  }

  const usuario = await Usuario.findByPk(usuarioId, { transaction });
  const hoy = fechaActualEnZona(usuario?.zonaHoraria ?? 'America/Guayaquil');
  for (const cuota of cuotas) {
    cuota.estado =
      Number(cuota.montoPagado) >= Number(cuota.monto)
        ? 'pagada'
        : cuota.fechaVencimiento < hoy
          ? 'vencida'
          : Number(cuota.montoPagado) > 0
            ? 'parcial'
            : 'pendiente';
    cuota.actualizadoEn = ahora;
    await cuota.save({ transaction });
  }

  const saldoFinal = Math.max(0, saldo - monto);
  const hayVencida = cuotas.some((c) => c.estado === 'vencida');
  venta.estado =
    saldoFinal === 0
      ? 'pagada'
      : hayVencida
        ? 'vencida'
        : totalPagado + monto > 0
          ? 'abonada'
          : 'pendiente';
  venta.revisar = venta.revisar || revisar;
  venta.actualizadoEn = ahora;
  await venta.save({ transaction });

  if (saldoFinal === 0) {
    await obtenerBaseDatos().query(
      `UPDATE recordatorios SET estado='cancelado', actualizado_en=:ahora
       WHERE usuario_id=:usuarioId AND estado='pendiente'
         AND cuota_id IN (SELECT id FROM cuotas WHERE venta_id=:ventaId AND usuario_id=:usuarioId)`,
      { replacements: { ahora, usuarioId, ventaId: venta.id }, transaction },
    );
  }

  return abono;
};

export const resolverMovimientoConciliacion = async (
  usuarioId: string,
  sesionWebId: string,
  movimientoId: string,
  entrada: EntradaResolverMovimiento,
): Promise<DetalleConciliacionActual> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const mov = await ConciliacionMovimiento.findOne({
      where: { id: movimientoId, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!mov) {
      throw new ErrorControlOperaciones('transicion_invalida', 'El movimiento no está disponible');
    }
    const conciliacion = await ConciliacionControl.findOne({
      where: { id: mov.conciliacionId, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!conciliacion || conciliacion.estado === 'cerrada') {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'La conciliación ya fue cerrada. Reábrela si necesitas ajustar movimientos',
      );
    }

    if (mov.decision !== 'pendiente') {
      const mismaDecision =
        (entrada.accion === 'vincular_existente' && mov.decision === 'enlazado_existente') ||
        ((entrada.accion === 'registrar_nuevo' || entrada.accion === 'mantener_separado') &&
          mov.decision === 'registrado_nuevo') ||
        (entrada.accion === 'descartar' && mov.decision === 'descartado');
      if (mismaDecision) {
        return obtenerConciliacionActual(usuarioId, sesionWebId, transaction);
      }
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'Este movimiento ya fue conciliado previamente',
      );
    }

    const ahora = new Date();
    if (entrada.accion === 'vincular_existente') {
      const abonoId = entrada.entidad_vinculada_id ?? mov.abonoRelacionadoId;
      if (!abonoId) {
        throw new ErrorControlOperaciones(
          'transicion_invalida',
          'Selecciona un abono existente para vincular',
        );
      }
      const abono = await Abono.findOne({
        where: { id: abonoId, usuarioId, estado: 'vigente' },
        transaction,
      });
      if (!abono) {
        throw new ErrorControlOperaciones('transicion_invalida', 'El abono a vincular no existe');
      }
      mov.abonoRelacionadoId = abono.id;
      mov.ventaId = abono.ventaId;
      mov.decision = 'enlazado_existente';
    } else if (entrada.accion === 'registrar_nuevo' || entrada.accion === 'mantener_separado') {
      const ventaId = entrada.venta_id ?? mov.ventaId;
      if (!ventaId) {
        throw new ErrorControlOperaciones(
          'transicion_invalida',
          'Selecciona la venta asociada al cobro',
        );
      }
      const metodoPago: 'efectivo' | 'transferencia' =
        entrada.metodo_pago ??
        (mov.metodoPago === 'transferencia' ? 'transferencia' : 'efectivo');
      const abonoCreado = await registrarAbonoDesdeConciliacion(
        usuarioId,
        ventaId,
        Number(mov.monto),
        mov.fechaNegocio,
        metodoPago,
        mov.idOperacionOrigen ?? `conciliacion:${mov.id}`,
        transaction,
      );
      mov.abonoRelacionadoId = abonoCreado.id;
      mov.ventaId = ventaId;
      mov.decision = 'registrado_nuevo';
      mov.datosJson = {
        ...(mov.datosJson ?? {}),
        mantenido_separado: entrada.accion === 'mantener_separado',
      };
    } else {
      mov.decision = 'descartado';
    }

    if (entrada.observacion) {
      mov.nota = entrada.observacion;
    }
    mov.resueltoEn = ahora;
    await mov.save({ transaction });

    return obtenerConciliacionActual(usuarioId, sesionWebId, transaction);
  });





export const cerrarConciliacion = async (
  usuarioId: string,
  sesionWebId: string,
  entrada: EntradaCerrarConciliacion,
): Promise<DetalleConciliacionActual> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    if (
      typeof entrada.version_esperada === 'number' &&
      Number(control.version) !== entrada.version_esperada
    ) {
      throw new ErrorControlOperaciones(
        'control_version_obsoleta',
        'El estado del control cambió. Actualiza antes de cerrar la conciliación',
        serializarControl(control, sesionWebId),
      );
    }

    const conciliacion = await ConciliacionControl.findOne({
      where: { usuarioId, estado: 'abierta' },
      order: [['creadoEn', 'DESC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!conciliacion) {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'No existe una conciliación abierta para cerrar',
        serializarControl(control, sesionWebId),
      );
    }

    const pendientes = await ConciliacionMovimiento.count({
      where: {
        conciliacionId: conciliacion.id,
        usuarioId,
        decision: 'pendiente',
      },
      transaction,
    });
    if (pendientes > 0) {
      throw new ErrorControlOperaciones(
        'conciliacion_pendiente',
        `Aún hay ${pendientes} movimiento(s) pendiente(s) de conciliar antes de cerrar`,
        serializarControl(control, sesionWebId),
      );
    }

    const ahora = new Date();
    conciliacion.estado = 'cerrada';
    conciliacion.tipoCierre = entrada.tipo_cierre;
    conciliacion.fundamentoCierre = entrada.fundamento.trim();
    conciliacion.cerradoEn = ahora;
    conciliacion.actualizadoEn = ahora;
    await conciliacion.save({ transaction });

    control.requiereConciliacion = false;
    control.motivoBloqueo = null;
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    await registrarEventoAuditoriaSeguro({
      actorId: usuarioId,
      actorRol: 'MERCHANT',
      accion: 'control.conciliacion.cerrar',
      entidad: 'conciliacion_control',
      entidadId: conciliacion.id,
      resultado: 'exito',
      motivo: entrada.tipo_cierre,
      metadatos: { tipoCierre: entrada.tipo_cierre, version: Number(control.version) },
      transaction,
    });

    return obtenerConciliacionActual(usuarioId, sesionWebId, transaction);
  });





export const reabrirConciliacion = async (
  usuarioId: string,
  sesionWebId: string,
  motivo: string,
): Promise<DetalleConciliacionActual> =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const control = await asegurarControlOperacion(usuarioId, transaction);
    const conciliacion = await ConciliacionControl.findOne({
      where: { usuarioId },
      order: [['creadoEn', 'DESC']],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!conciliacion) {
      throw new ErrorControlOperaciones(
        'transicion_invalida',
        'No existe un historial de conciliación para reabrir',
        serializarControl(control, sesionWebId),
      );
    }

    const ahora = new Date();
    conciliacion.estado = 'abierta';
    conciliacion.motivo = motivo.trim().slice(0, 64);
    conciliacion.reabiertoEn = ahora;
    conciliacion.actualizadoEn = ahora;
    await conciliacion.save({ transaction });

    control.requiereConciliacion = true;
    control.motivoBloqueo = 'conciliacion_reabierta';
    control.version = Number(control.version) + 1;
    control.actualizadoEn = ahora;
    await control.save({ transaction });

    await registrarEventoAuditoriaSeguro({
      actorId: usuarioId,
      actorRol: 'MERCHANT',
      accion: 'control.conciliacion.reabrir',
      entidad: 'conciliacion_control',
      entidadId: conciliacion.id,
      resultado: 'exito',
      motivo: motivo.trim().slice(0, 120),
      metadatos: { version: Number(control.version) },
      transaction,
    });

    return obtenerConciliacionActual(usuarioId, sesionWebId, transaction);
  });

export const importarMovimientosDesdeMovilRecuperado = async (
  usuarioId: string,
  credencial: { contrasena?: string | undefined; idTokenGoogle?: string | undefined },
  movimientos: EntradaMovimientoConciliacion[],
): Promise<DetalleConciliacionActual> => {
  const usuario = await Usuario.findByPk(usuarioId);
  if (!usuario) {
    throw new ErrorControlOperaciones('reautenticacion_requerida', 'Usuario no disponible');
  }
  try {
    await verificarCredencialReautenticacion(usuario, credencial);
  } catch (err) {
    if (err instanceof ErrorWebAuth) {
      throw new ErrorControlOperaciones(
        'reautenticacion_requerida',
        'Confirma tu identidad con contraseña o Google para transferir movimientos a conciliación',
      );
    }
    throw err;
  }
  return importarMovimientosConciliacion(usuarioId, 'movil-recuperado', movimientos);
};




