import { randomUUID } from 'node:crypto';
import { Op } from 'sequelize';

import {
  Abono,
  Cliente,
  Cuota,
  Egreso,
  Usuario,
  Venta,
  VentaItem,
} from '../models/index.js';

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

  const [ventasMes, ventasCredito, egresosMes, totalClientes] = await Promise.all([
    Venta.findAll({
      attributes: ['total', 'estado'],
      where: {
        usuarioId,
        estado: { [Op.ne]: 'anulada' },
        fecha: { [Op.gte]: inicioMes },
      },
      raw: true,
    }),
    Venta.findAll({
      attributes: ['id', 'total', 'estado'],
      where: {
        usuarioId,
        modalidad: 'credito',
        estado: { [Op.in]: ['pendiente', 'abonada', 'vencida'] },
      },
      raw: true,
    }),
    Egreso.findAll({
      attributes: ['monto', 'tipo'],
      where: {
        usuarioId,
        estado: 'vigente',
        fecha: { [Op.gte]: inicioMes },
      },
      raw: true,
    }),
    Cliente.count({ where: { usuarioId } }),
  ]);

  const idsCredito = ventasCredito.map((v) => v.id);
  const [abonosCredito, cuotasProximas] =
    idsCredito.length > 0
      ? await Promise.all([
          Abono.findAll({
            attributes: ['ventaId', 'monto'],
            where: {
              usuarioId,
              ventaId: { [Op.in]: idsCredito },
              estado: 'vigente',
            },
            raw: true,
          }),
          Cuota.findAll({
            attributes: ['id', 'ventaId', 'numero', 'fechaVencimiento', 'monto', 'montoPagado', 'estado'],
            where: {
              usuarioId,
              ventaId: { [Op.in]: idsCredito },
              estado: { [Op.in]: ['pendiente', 'parcial', 'vencida'] },
            },
            order: [
              ['fechaVencimiento', 'ASC'],
              ['numero', 'ASC'],
            ],
            limit: 8,
            raw: true,
          }),
        ])
      : [[], []];

  const pagadoPorVenta = new Map<string, number>();
  for (const a of abonosCredito) {
    pagadoPorVenta.set(a.ventaId, (pagadoPorVenta.get(a.ventaId) ?? 0) + Number(a.monto));
  }

  let saldoPorCobrar = 0;
  for (const v of ventasCredito) {
    const pagado = pagadoPorVenta.get(v.id) ?? 0;
    saldoPorCobrar += Math.max(0, Number(v.total) - pagado);
  }

  const totalVentasMes = ventasMes.reduce((acc, v) => acc + Number(v.total), 0);
  const totalEgresosMes = egresosMes.reduce((acc, e) => acc + Number(e.monto), 0);

  const idsVentasCuotas = [...new Set(cuotasProximas.map((c) => c.ventaId))];
  const ventasDeCuotas =
    idsVentasCuotas.length > 0
      ? await Venta.findAll({
          attributes: ['id', 'clienteId'],
          where: { usuarioId, id: { [Op.in]: idsVentasCuotas } },
          raw: true,
        })
      : [];
  const idsClientes = [
    ...new Set(ventasDeCuotas.map((v) => v.clienteId).filter((id): id is string => Boolean(id))),
  ];
  const clientesCuotas =
    idsClientes.length > 0
      ? await Cliente.findAll({
          attributes: ['id', 'nombre'],
          where: { usuarioId, id: { [Op.in]: idsClientes } },
          raw: true,
        })
      : [];

  const nombreClienteMap = new Map(clientesCuotas.map((c) => [c.id, c.nombre]));
  const clientePorVenta = new Map(ventasDeCuotas.map((v) => [v.id, v.clienteId]));

  return {
    totalVentasMes,
    totalEgresosMes,
    balanceMes: totalVentasMes - totalEgresosMes,
    saldoPorCobrar,
    creditosActivos: ventasCredito.length,
    totalClientes,
    hoy,
    proximasCuotas: cuotasProximas.map((c) => {
      const clienteId = clientePorVenta.get(c.ventaId);
      const saldoCuota = Math.max(0, Number(c.monto) - Number(c.montoPagado));
      return {
        id: c.id,
        ventaId: c.ventaId,
        clienteNombre: (clienteId ? nombreClienteMap.get(clienteId) : null) ?? 'Cliente',
        numero: c.numero,
        fechaVencimiento: c.fechaVencimiento,
        saldo: saldoCuota,
        estado: c.fechaVencimiento < hoy ? 'vencida' : c.estado,
      };
    }),
  };
};

export const listarClientesComercioWeb = async (usuarioId: string, busqueda?: string) => {
  const where: Record<string, unknown> = { usuarioId };
  if (busqueda?.trim()) {
    where[Op.or as unknown as string] = [
      { nombre: { [Op.iLike]: `%${busqueda.trim()}%` } },
      { telefono: { [Op.iLike]: `%${busqueda.trim()}%` } },
    ];
  }

  const [usuario, clientes, ventasActivas, ventasCreditoTodas] = await Promise.all([
    Usuario.findByPk(usuarioId, { attributes: ['zonaHoraria'] }),
    Cliente.findAll({
      where,
      order: [
        ['nombre', 'ASC'],
        ['id', 'ASC'],
      ],
      raw: true,
    }),
    Venta.findAll({
      attributes: ['id', 'clienteId', 'total'],
      where: {
        usuarioId,
        modalidad: 'credito',
        estado: { [Op.in]: ['pendiente', 'abonada', 'vencida'] },
      },
      raw: true,
    }),
    Venta.findAll({
      attributes: ['id', 'clienteId', 'estado'],
      where: {
        usuarioId,
        modalidad: 'credito',
        estado: { [Op.ne]: 'anulada' },
      },
      raw: true,
    }),
  ]);

  const idsVentas = ventasActivas.map((v) => v.id);
  const idsVentasCredito = ventasCreditoTodas.map((v) => v.id);
  const [abonos, cuotasCredito] = await Promise.all([
    idsVentas.length > 0
      ? Abono.findAll({
          attributes: ['ventaId', 'monto'],
          where: { usuarioId, ventaId: { [Op.in]: idsVentas }, estado: 'vigente' },
          raw: true,
        })
      : [],
    idsVentasCredito.length > 0
      ? Cuota.findAll({
          attributes: ['ventaId', 'estado', 'fechaVencimiento', 'actualizadoEn'],
          where: { usuarioId, ventaId: { [Op.in]: idsVentasCredito } },
          raw: true,
        })
      : [],
  ]);

  const pagadoPorVenta = new Map<string, number>();
  for (const a of abonos) {
    pagadoPorVenta.set(a.ventaId, (pagadoPorVenta.get(a.ventaId) ?? 0) + Number(a.monto));
  }

  const saldoPorCliente = new Map<string, number>();
  const creditosPorCliente = new Map<string, number>();
  for (const v of ventasActivas) {
    if (!v.clienteId) continue;
    const saldo = Math.max(0, Number(v.total) - (pagadoPorVenta.get(v.id) ?? 0));
    saldoPorCliente.set(v.clienteId, (saldoPorCliente.get(v.clienteId) ?? 0) + saldo);
    creditosPorCliente.set(v.clienteId, (creditosPorCliente.get(v.clienteId) ?? 0) + 1);
  }

  const clientePorVenta = new Map<string, string>();
  const tieneCreditoPorCliente = new Set<string>();
  for (const v of ventasCreditoTodas) {
    if (!v.clienteId) continue;
    clientePorVenta.set(v.id, v.clienteId);
    tieneCreditoPorCliente.add(v.clienteId);
  }

  const zona = usuario?.zonaHoraria ?? 'America/Guayaquil';
  const hoy = formatearYmdZona(new Date(), zona);
  const tieneVencidaPorCliente = new Set<string>();
  const tuvoAtrasoPorCliente = new Set<string>();
  for (const q of cuotasCredito) {
    const cId = clientePorVenta.get(q.ventaId);
    if (!cId) continue;
    if (q.estado === 'vencida' || (q.estado !== 'pagada' && q.fechaVencimiento < hoy)) {
      tieneVencidaPorCliente.add(cId);
    } else if (q.estado === 'pagada' && q.actualizadoEn) {
      const fechaPago = formatearYmdZona(new Date(q.actualizadoEn), zona);
      if (fechaPago > q.fechaVencimiento) {
        tuvoAtrasoPorCliente.add(cId);
      }
    }
  }

  const obtenerComportamiento = (
    cId: string,
  ): 'puntual' | 'con_atrasos' | 'moroso' | 'sin_creditos' => {
    if (!tieneCreditoPorCliente.has(cId)) return 'sin_creditos';
    if (tieneVencidaPorCliente.has(cId)) return 'moroso';
    if (tuvoAtrasoPorCliente.has(cId)) return 'con_atrasos';
    return 'puntual';
  };

  return clientes.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    telefono: c.telefono,
    direccion: c.direccion,
    notas: c.notas,
    recordatoriosActivos: Boolean(c.recordatoriosActivos),
    limiteCredito:
      c.limiteCredito === null || c.limiteCredito === undefined ? null : Number(c.limiteCredito),
    comportamientoPago: obtenerComportamiento(c.id),
    saldoPendiente: saldoPorCliente.get(c.id) ?? 0,
    creditosActivos: creditosPorCliente.get(c.id) ?? 0,
    actualizadoEn: new Date(c.actualizadoEn).toISOString(),
  }));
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

export const listarVentasComercioWeb = async (
  usuarioId: string,
  filtros: {
    estado?: string | undefined;
    modalidad?: 'contado' | 'credito' | undefined;
  },
) => {
  const where: Record<string, unknown> = { usuarioId };
  if (filtros.estado && filtros.estado !== 'todas') {
    where.estado = filtros.estado;
  }
  if (filtros.modalidad) {
    where.modalidad = filtros.modalidad;
  }

  const ventas = await Venta.findAll({
    where,
    order: [
      ['fecha', 'DESC'],
      ['creadoEn', 'DESC'],
    ],
    limit: 150,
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

  return ventas.map((v) => {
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
};

export const obtenerDetalleVentaComercioWeb = async (usuarioId: string, ventaId: string) => {
  const venta = await Venta.findOne({ where: { id: ventaId, usuarioId } });
  if (!venta) return null;

  const [cliente, items, cuotas, abonos] = await Promise.all([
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
  ]);

  const total = Number(venta.total);
  const pagado =
    venta.estado === 'anulada'
      ? 0
      : abonos
          .filter((a) => a.estado === 'vigente')
          .reduce((acc, a) => acc + Number(a.monto), 0);
  const saldo = venta.estado === 'anulada' ? 0 : Math.max(0, total - pagado);

  return {
    id: venta.id,
    clienteNombre: cliente?.nombre ?? 'Consumidor final',
    clienteTelefono: cliente?.telefono ?? null,
    modalidad: venta.modalidad,
    total,
    pagado,
    saldo,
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
    abonos: abonos.map((a) => ({
      id: a.id,
      monto: Number(a.monto),
      fecha: a.fecha,
      metodoPago: a.metodoPago,
      referencia: a.referencia,
      tipo: a.tipo,
      estado: a.estado,
      codigoComprobante: a.codigoComprobante ?? a.codigoProvisional ?? null,
      comprobanteImagenUrl: a.comprobanteImagenUrl ?? null,
    })),
  };
};

export const listarEgresosComercioWeb = async (
  usuarioId: string,
  filtros: { tipo?: 'gasto' | 'inversion' | undefined },
) => {
  const where: Record<string, unknown> = { usuarioId };
  if (filtros.tipo) {
    where.tipo = filtros.tipo;
  }

  const filas = await Egreso.findAll({
    where,
    order: [
      ['fecha', 'DESC'],
      ['creadoEn', 'DESC'],
    ],
    limit: 200,
    raw: true,
  });

  return filas.map((e) => ({
    id: e.id,
    tipo: e.tipo,
    concepto: e.concepto,
    monto: Number(e.monto),
    fecha: e.fecha,
    estado: e.estado,
    motivoAnulacion: e.motivoAnulacion,
    actualizadoEn: new Date(e.actualizadoEn).toISOString(),
  }));
};

export const crearEgresoComercioWeb = async (
  usuarioId: string,
  datos: {
    tipo: 'gasto' | 'inversion';
    concepto: string;
    monto: number;
    fecha: string;
  },
) => {
  const ahora = new Date();
  const creado = await Egreso.create({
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
