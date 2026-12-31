import { randomUUID } from 'node:crypto';
import { Op, QueryTypes } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import {
  Abono,
  AbonoCuota,
  Cliente,
  Cuota,
  Egreso,
  Usuario,
  Venta,
  VentaItem,
} from '../models/index.js';
import { registrarEventoAuditoriaSeguro } from './auditoria.service.js';
import {
  verificarControlMutacion,
  type ContextoControlMutacion,
} from './controlOperaciones.service.js';
import { fechaActualEnZona } from './sync.service.js';

export const formatearYmdZona = (fecha: Date, zona: string): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: zona,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(fecha);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Guayaquil',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(fecha);
  }
};

export const obtenerResumenComercioWeb = async (usuarioId: string) => {
  const usuario = await Usuario.findByPk(usuarioId, { attributes: ['zonaHoraria'] });
  const hoy = formatearYmdZona(new Date(), usuario?.zonaHoraria ?? 'America/Guayaquil');
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  const bd = obtenerBaseDatos();

  // R-03: agregaciones SQL en lugar de cargar todas las filas de ventas, egresos y abonos
  const [[ventasMesFila], [egresosMesFila], [carteraFila], totalClientes, cuotasProximas] =
    await Promise.all([
      bd.query<{ total: string | number }>(
        `SELECT COALESCE(SUM(total), 0)::bigint AS total
         FROM ventas
         WHERE usuario_id = :usuarioId AND estado <> 'anulada' AND fecha >= :inicioMes`,
        { replacements: { usuarioId, inicioMes }, type: QueryTypes.SELECT },
      ),
      bd.query<{ total: string | number }>(
        `SELECT COALESCE(SUM(monto), 0)::bigint AS total
         FROM egresos
         WHERE usuario_id = :usuarioId AND estado = 'vigente' AND fecha >= :inicioMes`,
        { replacements: { usuarioId, inicioMes }, type: QueryTypes.SELECT },
      ),
      bd.query<{ creditos_activos: number; saldo_por_cobrar: string | number }>(
        `SELECT
           COUNT(*)::int AS creditos_activos,
           COALESCE(SUM(GREATEST(0, v.total - COALESCE(a.pagado, 0))), 0)::bigint AS saldo_por_cobrar
         FROM ventas v
         LEFT JOIN (
           SELECT venta_id, SUM(monto)::bigint AS pagado
           FROM abonos
           WHERE usuario_id = :usuarioId AND estado = 'vigente'
           GROUP BY venta_id
         ) a ON a.venta_id = v.id
         WHERE v.usuario_id = :usuarioId
           AND v.modalidad = 'credito'
           AND v.estado IN ('pendiente', 'abonada', 'vencida')`,
        { replacements: { usuarioId }, type: QueryTypes.SELECT },
      ),
      Cliente.count({ where: { usuarioId } }),
      bd.query<{
        id: string;
        ventaId: string;
        numero: number;
        fechaVencimiento: string;
        monto: string | number;
        montoPagado: string | number;
        estado: string;
        clienteNombre: string;
      }>(
        `SELECT
           q.id,
           q.venta_id AS "ventaId",
           q.numero,
           q.fecha_vencimiento AS "fechaVencimiento",
           q.monto,
           q.monto_pagado AS "montoPagado",
           q.estado,
           COALESCE(c.nombre, 'Cliente') AS "clienteNombre"
         FROM cuotas q
         INNER JOIN ventas v ON v.id = q.venta_id AND v.usuario_id = :usuarioId
         LEFT JOIN clientes c ON c.id = v.cliente_id AND c.usuario_id = :usuarioId
         WHERE q.usuario_id = :usuarioId
           AND q.estado IN ('pendiente', 'parcial', 'vencida')
           AND v.modalidad = 'credito'
           AND v.estado IN ('pendiente', 'abonada', 'vencida')
         ORDER BY q.fecha_vencimiento ASC, q.numero ASC
         LIMIT 8`,
        { replacements: { usuarioId }, type: QueryTypes.SELECT },
      ),
    ]);

  const totalVentasMes = Number(ventasMesFila?.total ?? 0);
  const totalEgresosMes = Number(egresosMesFila?.total ?? 0);
  const saldoPorCobrar = Number(carteraFila?.saldo_por_cobrar ?? 0);
  const creditosActivos = Number(carteraFila?.creditos_activos ?? 0);

  return {
    totalVentasMes,
    totalEgresosMes,
    balanceMes: totalVentasMes - totalEgresosMes,
    saldoPorCobrar,
    creditosActivos,
    totalClientes,
    hoy,
    proximasCuotas: cuotasProximas.map((c) => {
      const saldoCuota = Math.max(0, Number(c.monto) - Number(c.montoPagado));
      return {
        id: c.id,
        ventaId: c.ventaId,
        clienteNombre: c.clienteNombre || 'Cliente',
        numero: c.numero,
        fechaVencimiento: c.fechaVencimiento,
        saldo: saldoCuota,
        estado: c.fechaVencimiento < hoy ? 'vencida' : c.estado,
      };
    }),
  };
};

export const listarClientesComercioWebPaginado = async (
  usuarioId: string,
  filtros: {
    busqueda?: string | undefined;
    pagina?: number | undefined;
    limite?: number | undefined;
  },
) => {
  const where: Record<string, unknown> = { usuarioId };
  if (filtros.busqueda?.trim()) {
    where[Op.or as unknown as string] = [
      { nombre: { [Op.iLike]: `%${filtros.busqueda.trim()}%` } },
      { telefono: { [Op.iLike]: `%${filtros.busqueda.trim()}%` } },
    ];
  }

  const tienePaginacion = filtros.pagina !== undefined || filtros.limite !== undefined;
  const limite = tienePaginacion
    ? Math.min(200, Math.max(1, Math.floor(filtros.limite ?? 50)))
    : undefined;
  const pagina = Math.max(1, Math.floor(filtros.pagina ?? 1));

  const [usuario, resultadoClientes] = await Promise.all([
    Usuario.findByPk(usuarioId, { attributes: ['zonaHoraria'] }),
    limite
      ? Cliente.findAndCountAll({
          where,
          order: [
            ['nombre', 'ASC'],
            ['id', 'ASC'],
          ],
          limit: limite,
          offset: (pagina - 1) * limite,
          raw: true,
        })
      : Cliente.findAll({
          where,
          order: [
            ['nombre', 'ASC'],
            ['id', 'ASC'],
          ],
          raw: true,
        }).then((rows) => ({ rows, count: rows.length })),
  ]);

  const { rows: clientes, count: totalRegistros } = resultadoClientes;
  const paginacion = {
    pagina,
    limite: limite ?? totalRegistros,
    totalRegistros,
    totalPaginas:
      !limite || totalRegistros === 0 ? (totalRegistros === 0 ? 0 : 1) : Math.ceil(totalRegistros / limite),
  };

  if (clientes.length === 0) {
    return { clientes: [], paginacion };
  }

  const idsClientes = clientes.map((c) => c.id);
  const zona = usuario?.zonaHoraria ?? 'America/Guayaquil';
  const hoy = formatearYmdZona(new Date(), zona);
  const bd = obtenerBaseDatos();

  // R-03: calcula saldos, creditos activos y comportamiento en SQL solo para los clientes listados
  const [resumenCreditos, resumenCuotas] = await Promise.all([
    bd.query<{
      clienteId: string;
      creditosActivos: number;
      saldoPendiente: string | number;
    }>(
      `SELECT
         v.cliente_id AS "clienteId",
         COUNT(*) FILTER (WHERE v.estado IN ('pendiente', 'abonada', 'vencida'))::int AS "creditosActivos",
         COALESCE(
           SUM(GREATEST(0, v.total - COALESCE(a.pagado, 0)))
             FILTER (WHERE v.estado IN ('pendiente', 'abonada', 'vencida')),
           0
         )::bigint AS "saldoPendiente"
       FROM ventas v
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(ab.monto), 0)::bigint AS pagado
         FROM abonos ab
         WHERE ab.venta_id = v.id AND ab.estado = 'vigente'
       ) a ON v.estado IN ('pendiente', 'abonada', 'vencida')
       WHERE v.usuario_id = :usuarioId
         AND v.modalidad = 'credito'
         AND v.estado <> 'anulada'
         AND v.cliente_id IN (:idsClientes)
       GROUP BY v.cliente_id`,
      { replacements: { usuarioId, idsClientes }, type: QueryTypes.SELECT },
    ),
    bd.query<{
      clienteId: string;
      tieneVencida: boolean;
      tuvoAtraso: boolean;
    }>(
      `SELECT
         v.cliente_id AS "clienteId",
         BOOL_OR(q.estado = 'vencida' OR (q.estado <> 'pagada' AND q.fecha_vencimiento < CAST(:hoy AS date))) AS "tieneVencida",
         BOOL_OR(
           q.estado = 'pagada'
           AND q.actualizado_en IS NOT NULL
           AND CAST(q.actualizado_en AT TIME ZONE :zona AS date) > q.fecha_vencimiento
         ) AS "tuvoAtraso"
       FROM cuotas q
       INNER JOIN ventas v ON v.id = q.venta_id AND v.usuario_id = :usuarioId
       WHERE q.usuario_id = :usuarioId
         AND v.modalidad = 'credito'
         AND v.estado <> 'anulada'
         AND v.cliente_id IN (:idsClientes)
       GROUP BY v.cliente_id`,
      { replacements: { usuarioId, idsClientes, hoy, zona }, type: QueryTypes.SELECT },
    ),
  ]);

  const creditoPorCliente = new Map(resumenCreditos.map((r) => [r.clienteId, r]));
  const cuotaPorCliente = new Map(resumenCuotas.map((r) => [r.clienteId, r]));

  const obtenerComportamiento = (
    cId: string,
  ): 'puntual' | 'con_atrasos' | 'moroso' | 'sin_creditos' => {
    const infoCredito = creditoPorCliente.get(cId);
    if (!infoCredito) return 'sin_creditos';
    const infoCuota = cuotaPorCliente.get(cId);
    if (infoCuota?.tieneVencida) return 'moroso';
    if (infoCuota?.tuvoAtraso) return 'con_atrasos';
    return 'puntual';
  };

  const lista = clientes.map((c) => {
    const infoCredito = creditoPorCliente.get(c.id);
    return {
      id: c.id,
      nombre: c.nombre,
      telefono: c.telefono,
      direccion: c.direccion,
      notas: c.notas,
      recordatoriosActivos: Boolean(c.recordatoriosActivos),
      limiteCredito:
        c.limiteCredito === null || c.limiteCredito === undefined ? null : Number(c.limiteCredito),
      comportamientoPago: obtenerComportamiento(c.id),
      saldoPendiente: Number(infoCredito?.saldoPendiente ?? 0),
      creditosActivos: Number(infoCredito?.creditosActivos ?? 0),
      actualizadoEn: new Date(c.actualizadoEn).toISOString(),
    };
  });

  return { clientes: lista, paginacion };
};

export const listarClientesComercioWeb = async (usuarioId: string, busqueda?: string) => {
  const { clientes } = await listarClientesComercioWebPaginado(usuarioId, { busqueda });
  return clientes;
};

export const crearClienteComercioWeb = async (
  usuarioId: string,
  datos: {
    nombre: string;
    telefono: string;
    direccion?: string | null | undefined;
    notas?: string | null | undefined;
    recordatoriosActivos?: boolean | undefined;
    limiteCredito?: number | null | undefined;
  },
) => {
  const ahora = new Date();
  const creado = await Cliente.create({
    id: randomUUID(),
    usuarioId,
    nombre: datos.nombre,
    telefono: datos.telefono,
    direccion: datos.direccion ?? null,
    notas: datos.notas ?? null,
    recordatoriosActivos: datos.recordatoriosActivos ?? true,
    limiteCredito: datos.limiteCredito ?? null,
    creadoEn: ahora,
    actualizadoEn: ahora,
  });

  return {
    id: creado.id,
    nombre: creado.nombre,
    telefono: creado.telefono,
    direccion: creado.direccion,
    notas: creado.notas,
    recordatoriosActivos: creado.recordatoriosActivos,
    limiteCredito:
      creado.limiteCredito === null || creado.limiteCredito === undefined
        ? null
        : Number(creado.limiteCredito),
    comportamientoPago: 'sin_creditos' as const,
    saldoPendiente: 0,
    creditosActivos: 0,
    actualizadoEn: creado.actualizadoEn.toISOString(),
  };
};

export interface EntradaVentaClienteDetalle {
  id: string;
  modalidad: 'contado' | 'credito';
  total: number;
  fecha: string;
  estado: 'pagada' | 'abonada' | 'pendiente' | 'vencida' | 'anulada';
  numeroCuotas: number | null;
  frecuencia: 'semanal' | 'quincenal' | 'mensual' | null;
  motivoAnulacion: string | null;
  revisar: boolean;
  codigoComprobante: string | null;
  creadoEn: Date;
}

export interface EntradaCuotaClienteDetalle {
  id: string;
  ventaId: string;
  numero: number;
  fechaVencimiento: string;
  monto: number;
  montoPagado: number;
  estado: 'pendiente' | 'parcial' | 'pagada' | 'vencida';
  actualizadoEn: Date;
}

export interface EntradaAbonoClienteDetalle {
  id: string;
  ventaId: string;
  monto: number;
  fecha: string;
  metodoPago: 'efectivo' | 'transferencia';
  referencia: string | null;
  tipo: 'contado' | 'pago_inicial' | 'abono';
  estado: 'vigente' | 'anulado';
  motivoAnulacion: string | null;
  revisar: boolean;
  codigoComprobante: string | null;
  creadoEn: Date;
}

// B.2 (T-05): cálculo puro de ficha de cliente en modo consulta web.
export const construirDetalleClienteWeb = (
  cliente: {
    id: string;
    nombre: string;
    telefono: string;
    direccion: string | null;
    notas: string | null;
    recordatoriosActivos: boolean;
    limiteCredito: number | null;
    actualizadoEn: Date;
  },
  ventas: EntradaVentaClienteDetalle[],
  cuotas: EntradaCuotaClienteDetalle[],
  abonos: EntradaAbonoClienteDetalle[],
  zonaHoraria: string,
  ahora = new Date(),
) => {
  const hoy = formatearYmdZona(ahora, zonaHoraria);
  const abonosPorVenta = new Map<string, EntradaAbonoClienteDetalle[]>();
  for (const a of abonos) {
    const lista = abonosPorVenta.get(a.ventaId) ?? [];
    lista.push(a);
    abonosPorVenta.set(a.ventaId, lista);
  }

  const cuotasPorVenta = new Map<string, EntradaCuotaClienteDetalle[]>();
  for (const q of cuotas) {
    const lista = cuotasPorVenta.get(q.ventaId) ?? [];
    lista.push(q);
    cuotasPorVenta.set(q.ventaId, lista);
  }

  let saldoPendiente = 0;
  let montoVencido = 0;
  let creditosActivos = 0;
  let tieneCredito = false;
  let tieneVencida = false;
  let tuvoAtraso = false;
  let proximaCuota: {
    ventaId: string;
    numero: number;
    fechaVencimiento: string;
    saldo: number;
    estado: 'pendiente' | 'parcial' | 'vencida';
  } | null = null;

  const creditos = ventas
    .filter((v) => v.modalidad === 'credito')
    .map((v) => {
      const anulada = v.estado === 'anulada';
      if (!anulada) tieneCredito = true;
      const abonosVenta = abonosPorVenta.get(v.id) ?? [];
      const pagado = anulada
        ? 0
        : abonosVenta
            .filter((a) => a.estado === 'vigente')
            .reduce((acc, a) => acc + Number(a.monto), 0);
      const pagoInicial = anulada
        ? 0
        : abonosVenta
            .filter((a) => a.estado === 'vigente' && a.tipo === 'pago_inicial')
            .reduce((acc, a) => acc + Number(a.monto), 0);
      const saldo = anulada ? 0 : Math.max(0, Number(v.total) - pagado);

      const cuotasVenta = (cuotasPorVenta.get(v.id) ?? [])
        .slice()
        .sort((a, b) => a.numero - b.numero)
        .map((c) => {
          const saldoCuota = anulada ? 0 : Math.max(0, Number(c.monto) - Number(c.montoPagado));
          const estadoReal =
            !anulada && c.estado !== 'pagada' && c.fechaVencimiento < hoy
              ? ('vencida' as const)
              : c.estado;
          if (!anulada && estadoReal === 'vencida' && saldoCuota > 0) {
            tieneVencida = true;
            montoVencido += saldoCuota;
          } else if (!anulada && c.estado === 'pagada' && c.actualizadoEn) {
            const fechaPago = formatearYmdZona(new Date(c.actualizadoEn), zonaHoraria);
            if (fechaPago > c.fechaVencimiento) tuvoAtraso = true;
          }
          if (!anulada && estadoReal !== 'pagada' && saldoCuota > 0) {
            if (
              !proximaCuota ||
              c.fechaVencimiento < proximaCuota.fechaVencimiento ||
              (c.fechaVencimiento === proximaCuota.fechaVencimiento && c.numero < proximaCuota.numero)
            ) {
              proximaCuota = {
                ventaId: v.id,
                numero: c.numero,
                fechaVencimiento: c.fechaVencimiento,
                saldo: saldoCuota,
                estado: estadoReal,
              };
            }
          }
          return {
            id: c.id,
            numero: c.numero,
            fechaVencimiento: c.fechaVencimiento,
            monto: Number(c.monto),
            montoPagado: Number(c.montoPagado),
            saldo: saldoCuota,
            estado: estadoReal,
          };
        });

      const tieneCuotaVencidaVenta = cuotasVenta.some((c) => c.estado === 'vencida' && c.saldo > 0);
      const estadoVenta = anulada
        ? ('anulada' as const)
        : saldo === 0
          ? ('pagada' as const)
          : tieneCuotaVencidaVenta
            ? ('vencida' as const)
            : pagado > 0
              ? ('abonada' as const)
              : ('pendiente' as const);

      if (!anulada && saldo > 0) {
        creditosActivos += 1;
        saldoPendiente += saldo;
      }

      return {
        ventaId: v.id,
        fecha: v.fecha,
        total: Number(v.total),
        pagoInicial,
        pagado,
        saldo,
        estado: estadoVenta,
        numeroCuotas: v.numeroCuotas,
        frecuencia: v.frecuencia,
        revisar: v.revisar,
        codigoComprobante: v.codigoComprobante,
        cuotas: cuotasVenta,
      };
    });

  const comportamientoPago: 'puntual' | 'con_atrasos' | 'moroso' | 'sin_creditos' = !tieneCredito
    ? 'sin_creditos'
    : tieneVencida
      ? 'moroso'
      : tuvoAtraso
        ? 'con_atrasos'
        : 'puntual';

  const creditoDisponible =
    cliente.limiteCredito !== null && cliente.limiteCredito !== undefined
      ? Math.max(0, Number(cliente.limiteCredito) - saldoPendiente)
      : null;

  const historial = [
    ...ventas.map((v) => ({
      id: v.id,
      tipoMovimiento: 'venta' as const,
      ventaId: v.id,
      fecha: v.fecha,
      titulo: v.modalidad === 'credito' ? 'Venta a crédito' : 'Venta al contado',
      estado: v.estado,
      importe: Number(v.total),
      esAnulado: v.estado === 'anulada',
      motivoAnulacion: v.motivoAnulacion,
      revisar: v.revisar,
      codigoComprobante: v.codigoComprobante,
      ordenFecha: new Date(v.creadoEn).getTime(),
    })),
    ...abonos.map((a) => ({
      id: a.id,
      tipoMovimiento: 'pago' as const,
      ventaId: a.ventaId,
      fecha: a.fecha,
      titulo:
        a.tipo === 'contado'
          ? 'Pago de contado'
          : a.tipo === 'pago_inicial'
            ? 'Pago inicial'
            : 'Abono',
      estado: a.estado,
      importe: Number(a.monto),
      esAnulado: a.estado === 'anulado',
      motivoAnulacion: a.motivoAnulacion,
      revisar: a.revisar,
      codigoComprobante: a.codigoComprobante,
      metodoPago: a.metodoPago,
      referencia: a.referencia,
      ordenFecha: new Date(a.creadoEn).getTime(),
    })),
  ].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.ordenFecha - a.ordenFecha);

  const ultimaActividad = historial[0]?.fecha ?? null;

  return {
    cliente: {
      id: cliente.id,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      direccion: cliente.direccion,
      notas: cliente.notas,
      recordatoriosActivos: Boolean(cliente.recordatoriosActivos),
      limiteCredito:
        cliente.limiteCredito === null || cliente.limiteCredito === undefined
          ? null
          : Number(cliente.limiteCredito),
      comportamientoPago,
      actualizadoEn: cliente.actualizadoEn.toISOString(),
    },
    resumen: {
      saldoPendiente,
      montoVencido,
      creditosActivos,
      limiteCredito:
        cliente.limiteCredito === null || cliente.limiteCredito === undefined
          ? null
          : Number(cliente.limiteCredito),
      creditoDisponible,
      proximaCuota,
      ultimaActividad,
    },
    creditos,
    historial,
    consultadoEn: ahora.toISOString(),
  };
};

export const obtenerDetalleClienteComercioWeb = async (usuarioId: string, clienteId: string) => {
  const [usuario, cliente] = await Promise.all([
    Usuario.findByPk(usuarioId, { attributes: ['zonaHoraria'] }),
    Cliente.findOne({ where: { id: clienteId, usuarioId } }),
  ]);
  if (!cliente) return null;

  const ventas = await Venta.findAll({
    where: { usuarioId, clienteId: cliente.id },
    order: [
      ['fecha', 'DESC'],
      ['creadoEn', 'DESC'],
    ],
    raw: true,
  });

  const idsVentas = ventas.map((v) => v.id);
  const [cuotas, abonos] =
    idsVentas.length > 0
      ? await Promise.all([
          Cuota.findAll({
            where: { usuarioId, ventaId: { [Op.in]: idsVentas } },
            order: [['numero', 'ASC']],
            raw: true,
          }),
          Abono.findAll({
            where: { usuarioId, ventaId: { [Op.in]: idsVentas } },
            order: [
              ['fecha', 'DESC'],
              ['creadoEn', 'DESC'],
            ],
            raw: true,
          }),
        ])
      : [[], []];

  return construirDetalleClienteWeb(
    {
      id: cliente.id,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      direccion: cliente.direccion,
      notas: cliente.notas,
      recordatoriosActivos: Boolean(cliente.recordatoriosActivos),
      limiteCredito:
        cliente.limiteCredito === null || cliente.limiteCredito === undefined
          ? null
          : Number(cliente.limiteCredito),
      actualizadoEn: new Date(cliente.actualizadoEn),
    },
    ventas.map((v) => ({
      id: v.id,
      modalidad: v.modalidad,
      total: Number(v.total),
      fecha: v.fecha,
      estado: v.estado,
      numeroCuotas: v.numeroCuotas,
      frecuencia: v.frecuencia,
      motivoAnulacion: v.motivoAnulacion,
      revisar: Boolean(v.revisar),
      codigoComprobante: v.codigoComprobante ?? v.codigoProvisional ?? null,
      creadoEn: new Date(v.creadoEn),
    })),
    cuotas.map((c) => ({
      id: c.id,
      ventaId: c.ventaId,
      numero: c.numero,
      fechaVencimiento: c.fechaVencimiento,
      monto: Number(c.monto),
      montoPagado: Number(c.montoPagado),
      estado: c.estado,
      actualizadoEn: new Date(c.actualizadoEn),
    })),
    abonos.map((a) => ({
      id: a.id,
      ventaId: a.ventaId,
      monto: Number(a.monto),
      fecha: a.fecha,
      metodoPago: a.metodoPago,
      referencia: a.referencia,
      tipo: a.tipo,
      estado: a.estado,
      motivoAnulacion: a.motivoAnulacion,
      revisar: Boolean(a.revisar),
      codigoComprobante: a.codigoComprobante ?? a.codigoProvisional ?? null,
      creadoEn: new Date(a.creadoEn),
    })),
    usuario?.zonaHoraria ?? 'America/Guayaquil',
  );
};

export const listarVentasComercioWebPaginado = async (
  usuarioId: string,
  filtros: {
    estado?: string | undefined;
    modalidad?: 'contado' | 'credito' | undefined;
    pagina?: number | undefined;
    limite?: number | undefined;
  },
) => {
  const where: Record<string, unknown> = { usuarioId };
  if (filtros.estado && filtros.estado !== 'todas') {
    where.estado = filtros.estado;
  }
  if (filtros.modalidad) {
    where.modalidad = filtros.modalidad;
  }

  const limite =
    typeof filtros.limite === 'number' && filtros.limite > 0
      ? Math.min(200, Math.floor(filtros.limite))
      : filtros.pagina !== undefined
        ? 50
        : 150;
  const pagina =
    typeof filtros.pagina === 'number' && filtros.pagina > 0 ? Math.floor(filtros.pagina) : 1;

  const { rows: ventas, count: totalRegistros } = await Venta.findAndCountAll({
    where,
    order: [
      ['fecha', 'DESC'],
      ['creadoEn', 'DESC'],
      ['id', 'DESC'],
    ],
    limit: limite,
    offset: (pagina - 1) * limite,
    raw: true,
  });

  const idsVentas = ventas.map((v) => v.id);
  const idsClientes = [
    ...new Set(ventas.map((v) => v.clienteId).filter((id): id is string => Boolean(id))),
  ];

  const [clientes, abonos] = await Promise.all([
    idsClientes.length > 0
      ? Cliente.findAll({
          attributes: ['id', 'nombre'],
          where: { usuarioId, id: { [Op.in]: idsClientes } },
          raw: true,
        })
      : [],
    idsVentas.length > 0
      ? Abono.findAll({
          attributes: ['ventaId', 'monto'],
          where: { usuarioId, ventaId: { [Op.in]: idsVentas }, estado: 'vigente' },
          raw: true,
        })
      : [],
  ]);

  const clienteMap = new Map(clientes.map((c) => [c.id, c.nombre]));
  const pagadoPorVenta = new Map<string, number>();
  for (const a of abonos) {
    pagadoPorVenta.set(a.ventaId, (pagadoPorVenta.get(a.ventaId) ?? 0) + Number(a.monto));
  }

  const lista = ventas.map((v) => {
    const total = Number(v.total);
    const pagado = v.estado === 'anulada' ? 0 : Math.min(total, pagadoPorVenta.get(v.id) ?? 0);
    const saldo = v.estado === 'anulada' ? 0 : Math.max(0, total - pagado);
    return {
      id: v.id,
      clienteId: v.clienteId,
      clienteNombre: (v.clienteId ? clienteMap.get(v.clienteId) : null) ?? 'Consumidor final',
      modalidad: v.modalidad,
      total,
      pagado,
      saldo,
      fecha: v.fecha,
      estado: v.estado,
      codigoComprobante: v.codigoComprobante ?? v.codigoProvisional ?? null,
    };
  });

  return {
    ventas: lista,
    paginacion: {
      pagina,
      limite,
      totalRegistros,
      totalPaginas: totalRegistros === 0 ? 0 : Math.ceil(totalRegistros / limite),
    },
  };
};

export const listarVentasComercioWeb = async (
  usuarioId: string,
  filtros: {
    estado?: string | undefined;
    modalidad?: 'contado' | 'credito' | undefined;
    pagina?: number | undefined;
    limite?: number | undefined;
  },
) => {
  const { ventas } = await listarVentasComercioWebPaginado(usuarioId, filtros);
  return ventas;
};

export const obtenerDetalleVentaComercioWeb = async (usuarioId: string, ventaId: string) => {
  const venta = await Venta.findOne({ where: { id: ventaId, usuarioId } });
  if (!venta) return null;

  const [cliente, items, cuotas, abonos, aplicaciones] = await Promise.all([
    venta.clienteId
      ? Cliente.findOne({ attributes: ['id', 'nombre', 'telefono'], where: { id: venta.clienteId, usuarioId } })
      : null,
    VentaItem.findAll({
      where: { ventaId: venta.id, usuarioId },
      order: [['creadoEn', 'ASC']],
      raw: true,
    }),
    Cuota.findAll({
      where: { ventaId: venta.id, usuarioId },
      order: [['numero', 'ASC']],
      raw: true,
    }),
    Abono.findAll({
      where: { ventaId: venta.id, usuarioId },
      order: [
        ['fecha', 'ASC'],
        ['creadoEn', 'ASC'],
      ],
      raw: true,
    }),
    AbonoCuota.findAll({
      where: { ventaId: venta.id, usuarioId },
      raw: true,
    }),
  ]);

  const aplicadoPorAbono = new Map<string, number>();
  for (const ap of aplicaciones) {
    aplicadoPorAbono.set(
      ap.abonoId,
      (aplicadoPorAbono.get(ap.abonoId) ?? 0) + Number(ap.montoAplicado),
    );
  }

  const total = Number(venta.total);
  const pagado =
    venta.estado === 'anulada'
      ? 0
      : abonos
          .filter((a) => a.estado === 'vigente')
          .reduce((acc, a) => acc + Number(a.monto), 0);
  const saldo = venta.estado === 'anulada' ? 0 : Math.max(0, total - pagado);

  const abonosDetallados = abonos.map((a) => {
    const montoRecibido = Number(a.monto);
    const montoAplicado =
      a.estado === 'anulado' ? 0 : (aplicadoPorAbono.get(a.id) ?? montoRecibido);
    const excedente = a.estado === 'anulado' ? 0 : Math.max(0, montoRecibido - montoAplicado);
    return {
      id: a.id,
      monto: montoRecibido,
      montoRecibido,
      montoAplicado,
      excedente,
      revisar: Boolean(a.revisar),
      fecha: a.fecha,
      metodoPago: a.metodoPago,
      referencia: a.referencia,
      tipo: a.tipo,
      estado: a.estado,
      motivoAnulacion: a.motivoAnulacion ?? null,
      codigoComprobante: a.codigoComprobante ?? a.codigoProvisional ?? null,
      comprobanteImagenUrl:
        a.comprobanteImagenClave || a.comprobanteImagenUrl
          ? `/api/v1/abonos/${a.id}/comprobante-imagen`
          : null,
    };
  });

  return {
    id: venta.id,
    clienteNombre: cliente?.nombre ?? 'Consumidor final',
    clienteTelefono: cliente?.telefono ?? null,
    modalidad: venta.modalidad,
    total,
    pagado,
    saldo,
    revisar: Boolean(venta.revisar),
    excedenteTotal: abonosDetallados.reduce((acc, a) => acc + a.excedente, 0),
    fecha: venta.fecha,
    estado: venta.estado,
    numeroCuotas: venta.numeroCuotas,
    frecuencia: venta.frecuencia,
    codigoComprobante: venta.codigoComprobante ?? venta.codigoProvisional ?? null,
    items: items.map((i) => ({
      id: i.id,
      concepto: i.concepto,
      cantidad: Number(i.cantidad),
      precioUnitario: Number(i.precioUnitario),
    })),
    cuotas: cuotas.map((c) => ({
      id: c.id,
      numero: c.numero,
      fechaVencimiento: c.fechaVencimiento,
      monto: Number(c.monto),
      montoPagado: Number(c.montoPagado),
      estado: c.estado,
    })),
    abonos: abonosDetallados,
  };
};

export class ErrorComercioWeb extends Error {
  constructor(
    public readonly codigo:
      | 'abono_no_disponible'
      | 'abono_no_anulable'
      | 'venta_anulada'
      | 'ya_anulada',
    public readonly mensaje: string,
    public readonly estadoHttp = 409,
  ) {
    super(mensaje);
  }
}

export const anularAbonoComercioWeb = async (
  usuarioId: string,
  abonoId: string,
  motivo: string,
  contextoControl?: ContextoControlMutacion,
) => {
  const ventaId = await obtenerBaseDatos().transaction(async (transaction) => {
    await verificarControlMutacion(usuarioId, contextoControl, transaction);
    const abono = await Abono.findOne({
      where: { id: abonoId, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!abono) {
      throw new ErrorComercioWeb('abono_no_disponible', 'El abono no está disponible', 404);
    }
    if (abono.tipo !== 'abono') {
      throw new ErrorComercioWeb('abono_no_anulable', 'Solo se pueden anular abonos a cuotas');
    }
    const venta = await Venta.findOne({
      where: { id: abono.ventaId, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!venta) {
      throw new ErrorComercioWeb('abono_no_disponible', 'La venta asociada no está disponible', 404);
    }
    if (venta.estado === 'anulada') {
      throw new ErrorComercioWeb('venta_anulada', 'No se puede anular un abono de una venta anulada');
    }
    if (abono.estado === 'anulado') {
      return venta.id;
    }

    const ahora = new Date();
    abono.estado = 'anulado';
    abono.motivoAnulacion = motivo.trim();
    abono.revisar = false;
    abono.actualizadoEn = ahora;
    await abono.save({ transaction });

    await AbonoCuota.destroy({ where: { ventaId: venta.id, usuarioId }, transaction });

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
      order: [
        ['creadoEn', 'ASC'],
        ['id', 'ASC'],
      ],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    for (const cuota of cuotas) {
      cuota.montoPagado = 0;
    }
    for (const vigente of abonosVigentes) {
      let restante = Number(vigente.monto);
      for (const cuota of cuotas) {
        const pendiente = Number(cuota.monto) - Number(cuota.montoPagado);
        if (pendiente <= 0 || restante <= 0) continue;
        const montoAplicado = Math.min(pendiente, restante);
        await AbonoCuota.create(
          {
            id: randomUUID(),
            usuarioId,
            ventaId: venta.id,
            abonoId: vigente.id,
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
      const sigueRevisar = restante > 0;
      if (Boolean(vigente.revisar) !== sigueRevisar) {
        vigente.revisar = sigueRevisar;
        vigente.actualizadoEn = ahora;
        await vigente.save({ transaction });
      }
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

    const totalPagado = abonosVigentes.reduce((s, a) => s + Number(a.monto), 0);
    const saldoFinal = Math.max(0, Number(venta.total) - totalPagado);
    const hayVencida = cuotas.some((cuota) => cuota.estado === 'vencida');
    venta.estado =
      saldoFinal === 0
        ? 'pagada'
        : hayVencida
          ? 'vencida'
          : totalPagado > 0
            ? 'abonada'
            : 'pendiente';
    venta.revisar = totalPagado > Number(venta.total);
    venta.actualizadoEn = ahora;
    await venta.save({ transaction });

    await registrarEventoAuditoriaSeguro({
      actorId: usuarioId,
      actorRol: 'MERCHANT',
      accion: 'abono.anular_web',
      entidad: 'abono',
      entidadId: abono.id,
      resultado: 'exito',
      motivo: motivo.trim(),
      metadatos: { ventaId: venta.id, sigueEnRevision: Boolean(venta.revisar) },
      transaction,
    });

    return venta.id;
  });

  return obtenerDetalleVentaComercioWeb(usuarioId, ventaId);
};

export const listarEgresosComercioWebPaginado = async (
  usuarioId: string,
  filtros: {
    tipo?: 'gasto' | 'inversion' | undefined;
    pagina?: number | undefined;
    limite?: number | undefined;
  },
) => {
  const where: Record<string, unknown> = { usuarioId };
  if (filtros.tipo) {
    where.tipo = filtros.tipo;
  }

  const limite =
    typeof filtros.limite === 'number' && filtros.limite > 0
      ? Math.min(200, Math.floor(filtros.limite))
      : filtros.pagina !== undefined
        ? 50
        : 200;
  const pagina =
    typeof filtros.pagina === 'number' && filtros.pagina > 0 ? Math.floor(filtros.pagina) : 1;

  const { rows: filas, count: totalRegistros } = await Egreso.findAndCountAll({
    where,
    order: [
      ['fecha', 'DESC'],
      ['creadoEn', 'DESC'],
      ['id', 'DESC'],
    ],
    limit: limite,
    offset: (pagina - 1) * limite,
    raw: true,
  });

  const egresos = filas.map((e) => ({
    id: e.id,
    tipo: e.tipo,
    concepto: e.concepto,
    monto: Number(e.monto),
    fecha: e.fecha,
    estado: e.estado,
    motivoAnulacion: e.motivoAnulacion,
    actualizadoEn: new Date(e.actualizadoEn).toISOString(),
  }));

  return {
    egresos,
    paginacion: {
      pagina,
      limite,
      totalRegistros,
      totalPaginas: totalRegistros === 0 ? 0 : Math.ceil(totalRegistros / limite),
    },
  };
};

export const listarEgresosComercioWeb = async (
  usuarioId: string,
  filtros: {
    tipo?: 'gasto' | 'inversion' | undefined;
    pagina?: number | undefined;
    limite?: number | undefined;
  },
) => {
  const { egresos } = await listarEgresosComercioWebPaginado(usuarioId, filtros);
  return egresos;
};

export const crearEgresoComercioWeb = async (
  usuarioId: string,
  datos: {
    tipo: 'gasto' | 'inversion';
    concepto: string;
    monto: number;
    fecha: string;
  },
  contextoControl?: ContextoControlMutacion,
) => {
  const ahora = new Date();
  const creado = await obtenerBaseDatos().transaction(async (transaction) => {
    await verificarControlMutacion(usuarioId, contextoControl, transaction);
    return Egreso.create(
      {
        id: randomUUID(),
        usuarioId,
        tipo: datos.tipo,
        concepto: datos.concepto,
        monto: datos.monto,
        fecha: datos.fecha,
        estado: 'vigente',
        motivoAnulacion: null,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
  });

  return {
    id: creado.id,
    tipo: creado.tipo,
    concepto: creado.concepto,
    monto: Number(creado.monto),
    fecha: creado.fecha,
    estado: creado.estado,
    motivoAnulacion: creado.motivoAnulacion,
    actualizadoEn: creado.actualizadoEn.toISOString(),
  };
};
