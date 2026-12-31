import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { Op, QueryTypes, UniqueConstraintError, type Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { obtenerSecretoCursorSync } from '../config/entorno.js';
import {
  Abono,
  AbonoCuota,
  Cliente,
  Cuota,
  Egreso,
  OperacionSync,
  Producto,
  Usuario,
  Venta,
  VentaItem,
} from '../models/index.js';
import type { PushSyncEntrada } from '../schemas/sync.schema.js';
import { calcularCronogramaCuotas } from '../utils/cronogramaCuotas.js';
import { serializarCliente } from './clientes.service.js';
import {
  ErrorControlOperaciones,
  validarControlOperacionMovil,
} from './controlOperaciones.service.js';
import { serializarEgreso } from './egresos.service.js';

type ResultadoOperacion = {
  id_operacion: string;
  resultado: 'aceptada' | 'duplicada' | 'rechazada' | 'reintentar';
  resultado_original: 'aceptada' | 'rechazada' | null;
  codigo: string | null;
  motivo: string | null;
  comprobante_definitivo: string | null;
  revisar: boolean;
  registros: Record<string, unknown> | null;
  diferencias: Array<{
    entidad: string;
    entidad_id: string;
    campos: Array<{ campo: string; valor_local: unknown; valor_servidor: unknown }>;
  }>;
};

type EntradaOperacion = PushSyncEntrada['operaciones'][number];

type ItemStockSync = {
  producto_id?: string | undefined;
  cantidad: number;
};

type ItemVentaStockSync = {
  id: string;
  producto_id?: string | undefined;
  cantidad: number;
};

// P0.4: descuenta stock bajo bloqueo y registra exactamente cuánto stock real se descontó por ítem.
async function descontarStockPorItems(
  usuarioId: string,
  items: ItemVentaStockSync[],
  ahora: Date,
  transaction: Transaction,
): Promise<Map<string, number | null>> {
  const descontadoPorItem = new Map<string, number | null>();
  const productoIds = Array.from(
    new Set(
      items
        .filter((item) => item.producto_id && item.cantidad > 0)
        .map((item) => item.producto_id as string),
    ),
  ).sort();
  if (productoIds.length === 0) return descontadoPorItem;

  const baseDatos = obtenerBaseDatos();
  const filas = await baseDatos.query<{ id: string; stock: number | string }>(
    `SELECT id, stock
     FROM productos
     WHERE usuario_id = :usuarioId AND id IN (:productoIds) AND stock IS NOT NULL
     ORDER BY id ASC
     FOR UPDATE`,
    {
      replacements: { usuarioId, productoIds },
      type: QueryTypes.SELECT,
      transaction,
    },
  );
  const stockDisponible = new Map<string, number>(
    filas.map((fila) => [fila.id, Number(fila.stock)]),
  );
  const actualizadoPorProducto = new Map<string, number>();

  for (const item of items) {
    if (!item.producto_id || item.cantidad <= 0 || !stockDisponible.has(item.producto_id)) {
      descontadoPorItem.set(item.id, null);
      continue;
    }
    const disponible = stockDisponible.get(item.producto_id) ?? 0;
    const descontado = Math.min(disponible, item.cantidad);
    const restante = disponible - descontado;
    stockDisponible.set(item.producto_id, restante);
    actualizadoPorProducto.set(item.producto_id, restante);
    descontadoPorItem.set(item.id, descontado);
  }

  for (const [productoId, nuevoStock] of actualizadoPorProducto.entries()) {
    await baseDatos.query(
      `UPDATE productos
       SET stock = :nuevoStock, actualizado_en = :ahora
       WHERE id = :productoId AND usuario_id = :usuarioId AND stock IS NOT NULL`,
      {
        replacements: { nuevoStock, ahora, productoId, usuarioId },
        type: QueryTypes.UPDATE,
        transaction,
      },
    );
  }

  return descontadoPorItem;
}

async function ajustarStockProductos(
  usuarioId: string,
  items: ItemStockSync[],
  accion: 'descontar' | 'devolver',
  ahora: Date,
  transaction: Transaction,
): Promise<void> {
  const cantidadesPorProducto = new Map<string, number>();
  for (const item of items) {
    if (!item.producto_id || item.cantidad <= 0) continue;
    cantidadesPorProducto.set(
      item.producto_id,
      (cantidadesPorProducto.get(item.producto_id) ?? 0) + item.cantidad,
    );
  }
  if (cantidadesPorProducto.size === 0) return;

  const baseDatos = obtenerBaseDatos();
  for (const [productoId, cantidad] of cantidadesPorProducto.entries()) {
    const expresion =
      accion === 'descontar'
        ? 'GREATEST(0, stock - :cantidad)'
        : 'stock + :cantidad';
    await baseDatos.query(
      `UPDATE productos
       SET stock = ${expresion}, actualizado_en = :ahora
       WHERE id = :productoId AND usuario_id = :usuarioId AND stock IS NOT NULL`,
      {
        replacements: { cantidad, ahora, productoId, usuarioId },
        type: QueryTypes.UPDATE,
        transaction,
      },
    );
  }
}
type OperacionVenta = Extract<EntradaOperacion, { tipo: 'venta.crear' }>;
type DatosVentaCredito = Extract<OperacionVenta['datos'], { modalidad: 'credito' }>;
type DatosVentaContado = Extract<OperacionVenta['datos'], { modalidad: 'contado' }>;
type OperacionVentaCredito = {
  id_operacion: string;
  entidad_id: string;
  datos: DatosVentaCredito;
};
type OperacionVentaContado = {
  id_operacion: string;
  entidad_id: string;
  datos: DatosVentaContado;
};

const resultadoRechazado = (
  idOperacion: string,
  codigo: string,
  motivo: string,
): ResultadoOperacion => ({
  id_operacion: idOperacion,
  resultado: 'rechazada',
  resultado_original: null,
  codigo,
  motivo,
  comprobante_definitivo: null,
  revisar: false,
  registros: null,
  diferencias: [],
});

// RN 5.5.1/RF-05: una dependencia ausente o ajena es indistinguible para el emisor.
const dependenciaPendiente = (idOperacion: string): ResultadoOperacion => ({
  ...resultadoRechazado(idOperacion, 'dependencia_pendiente', 'Falta sincronizar una dependencia'),
  resultado: 'reintentar',
});

export const generarCodigoComprobanteDefinitivo = async (
  usuarioId: string,
  transaction: Transaction,
): Promise<string> => {
  const db = obtenerBaseDatos();
  await db.query('SELECT id FROM usuarios WHERE id = :usuarioId FOR UPDATE', {
    replacements: { usuarioId },
    transaction,
  });
  const [filas] = await db.query(
    `SELECT GREATEST(
       COALESCE((SELECT MAX(CAST(codigo_comprobante AS INTEGER)) FROM ventas WHERE usuario_id = :usuarioId AND codigo_comprobante ~ '^[0-9]{6}$'), 0),
       COALESCE((SELECT MAX(CAST(codigo_comprobante AS INTEGER)) FROM abonos WHERE usuario_id = :usuarioId AND codigo_comprobante ~ '^[0-9]{6}$'), 0)
     ) AS maximo`,
    { replacements: { usuarioId }, transaction },
  );
  const fila = (filas as { maximo?: number | string | null }[])[0];
  const maximo = Number(fila?.maximo ?? 0);
  const siguiente = maximo + 1;
  if (!Number.isSafeInteger(siguiente) || siguiente > 999999) {
    throw new Error('codigo_comprobante_agotado');
  }
  return String(siguiente).padStart(6, '0');
};

const validarProductosDeItems = async (
  usuarioId: string,
  items: readonly { producto_id?: string | undefined }[],
  idOperacion: string,
  transaction: Transaction,
): Promise<ResultadoOperacion | null> => {
  const idsProductos = Array.from(
    new Set(
      items
        .map((item) => item.producto_id)
        .filter((id): id is string => typeof id === 'string'),
    ),
  );
  if (idsProductos.length === 0) return null;
  const productos = await Producto.findAll({
    attributes: ['id'],
    where: { id: idsProductos, usuarioId },
    transaction,
  });
  if (productos.length !== idsProductos.length) {
    return resultadoRechazado(idOperacion, 'datos_invalidos', 'Producto no disponible');
  }
  return null;
};

const procesarVentaCredito = async (
  usuarioId: string,
  operacion: OperacionVentaCredito,
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const datos = operacion.datos;
  const cliente = await Cliente.findOne({
    where: { id: datos.cliente_id, usuarioId },
    transaction,
  });
  if (!cliente)
    return dependenciaPendiente(operacion.id_operacion);
  const rechazoProducto = await validarProductosDeItems(
    usuarioId,
    datos.items,
    operacion.id_operacion,
    transaction,
  );
  if (rechazoProducto) return rechazoProducto;
  const idsItems = new Set(datos.items.map(({ id }) => id));
  const idsCuotas = new Set(datos.cuotas.map(({ id }) => id));
  const numerosCuotas = new Set(datos.cuotas.map(({ numero }) => numero));
  if (
    idsItems.size !== datos.items.length ||
    idsCuotas.size !== datos.cuotas.length ||
    datos.cuotas.length !== datos.numero_cuotas ||
    numerosCuotas.size !== datos.numero_cuotas ||
    !Array.from({ length: datos.numero_cuotas }, (_, indice) => indice + 1).every((numero) =>
      numerosCuotas.has(numero),
    )
  ) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'Los ítems o cuotas no son coherentes',
    );
  }
  const total = datos.items.reduce((acumulado, item) => {
    const subtotal = item.cantidad * item.precio_unitario;
    if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(acumulado + subtotal))
      return Number.NaN;
    return acumulado + subtotal;
  }, 0);
  // RF-17 CA7; RN 5.2.5: ningún cálculo monetario puede salir del rango entero seguro.
  if (!Number.isSafeInteger(total)) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'La cantidad, el precio o el total exceden el máximo permitido',
    );
  }
  const pagoInicial = datos.pago_inicial?.monto ?? 0;
  if (pagoInicial >= total) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      pagoInicial === total
        ? 'El pago cubre el total; registra una venta al contado'
        : 'El pago inicial no puede superar el total',
    );
  }
  let cronograma;
  try {
    cronograma = calcularCronogramaCuotas({
      montoTotal: total,
      pagoInicial,
      numeroCuotas: datos.numero_cuotas,
      frecuencia: datos.frecuencia,
      fechaPrimeraCuota: datos.fecha_primera_cuota,
    });
  } catch {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'El plan de cuotas no es válido',
    );
  }
  const existente = await Venta.findByPk(operacion.entidad_id, { transaction });
  if (existente) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'El identificador de la venta ya está en uso',
    );
  }

  const itemIds = datos.items.map(({ id }) => id);
  const cuotaIds = datos.cuotas.map(({ id }) => id);
  // R-05: verificacion por lotes en lugar de N+1 findByPk por item y cuota
  const [itemsExistentes, cuotasExistentes, pagoInicialExistente] = await Promise.all([
    itemIds.length > 0
      ? VentaItem.findAll({ where: { id: { [Op.in]: itemIds } }, attributes: ['id'], transaction })
      : Promise.resolve([]),
    cuotaIds.length > 0
      ? Cuota.findAll({ where: { id: { [Op.in]: cuotaIds } }, attributes: ['id'], transaction })
      : Promise.resolve([]),
    datos.pago_inicial
      ? Abono.findByPk(datos.pago_inicial.id, { attributes: ['id'], transaction })
      : Promise.resolve(null),
  ]);
  if (
    itemsExistentes.length > 0 ||
    cuotasExistentes.length > 0 ||
    pagoInicialExistente !== null
  ) {
    // RF-05: la respuesta es idéntica aunque el UUID pertenezca a otro usuario.
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'Uno o más identificadores de la venta ya están en uso',
    );
  }

  const ahora = new Date();
  const codigoComprobante = await generarCodigoComprobanteDefinitivo(usuarioId, transaction);
  await Venta.create(
    {
      id: operacion.entidad_id,
      usuarioId,
      clienteId: datos.cliente_id,
      modalidad: 'credito',
      total,
      fecha: datos.fecha,
      numeroCuotas: datos.numero_cuotas,
      frecuencia: datos.frecuencia,
      estado: pagoInicial > 0 ? 'abonada' : 'pendiente',
      revisar: false,
      codigoComprobante,
      codigoProvisional: datos.codigo_provisional ?? null,
      creadoEn: ahora,
      actualizadoEn: ahora,
    },
    { transaction },
  );
  const descontadoPorItem = await descontarStockPorItems(
    usuarioId,
    datos.items,
    ahora,
    transaction,
  );
  await VentaItem.bulkCreate(
    datos.items.map((item) => ({
      id: item.id,
      usuarioId,
      ventaId: operacion.entidad_id,
      productoId: item.producto_id ?? null,
      concepto: item.concepto,
      cantidad: item.cantidad,
      precioUnitario: item.precio_unitario,
      stockDescontado: descontadoPorItem.get(item.id) ?? null,
      creadoEn: ahora,
      actualizadoEn: ahora,
    })),
    { transaction },
  );
  const cuotaPorNumero = new Map(datos.cuotas.map((cuota) => [cuota.numero, cuota]));
  await Cuota.bulkCreate(
    cronograma.map((cuota) => ({
      id: cuotaPorNumero.get(cuota.numero)?.id,
      usuarioId,
      ventaId: operacion.entidad_id,
      numero: cuota.numero,
      fechaVencimiento: cuota.fecha,
      monto: cuota.monto,
      montoPagado: 0,
      estado: 'pendiente',
      creadoEn: ahora,
      actualizadoEn: ahora,
    })),
    { transaction },
  );
  if (datos.pago_inicial && pagoInicial > 0) {
    await Abono.create(
      {
        id: datos.pago_inicial.id,
        usuarioId,
        ventaId: operacion.entidad_id,
        monto: pagoInicial,
        fecha: datos.fecha,
        metodoPago: datos.pago_inicial.metodo_pago,
        referencia: datos.pago_inicial.referencia ?? null,
        tipo: 'pago_inicial',
        revisar: false,
        estado: 'vigente',
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
  }

  const diferencias: ResultadoOperacion['diferencias'] = [];
  if (datos.total !== total)
    diferencias.push({
      entidad: 'venta',
      entidad_id: operacion.entidad_id,
      campos: [{ campo: 'total', valor_local: datos.total, valor_servidor: total }],
    });
  for (const cuota of cronograma) {
    const local = cuotaPorNumero.get(cuota.numero);
    if (local && (local.monto !== cuota.monto || local.fecha_vencimiento !== cuota.fecha)) {
      const campos = [];
      if (local.monto !== cuota.monto)
        campos.push({ campo: 'monto', valor_local: local.monto, valor_servidor: cuota.monto });
      if (local.fecha_vencimiento !== cuota.fecha)
        campos.push({
          campo: 'fecha_vencimiento',
          valor_local: local.fecha_vencimiento,
          valor_servidor: cuota.fecha,
        });
      diferencias.push({ entidad: 'cuota', entidad_id: local.id, campos });
    }
  }
  const timestamp = ahora.toISOString();
  return {
    id_operacion: operacion.id_operacion,
    resultado: 'aceptada',
    resultado_original: null,
    codigo: null,
    motivo: null,
    comprobante_definitivo: codigoComprobante,
    revisar: false,
    diferencias,
    registros: {
      venta: {
        id: operacion.entidad_id,
        usuario_id: usuarioId,
        cliente_id: datos.cliente_id,
        modalidad: 'credito',
        total,
        fecha: datos.fecha,
        numero_cuotas: datos.numero_cuotas,
        frecuencia: datos.frecuencia,
        estado: pagoInicial > 0 ? 'abonada' : 'pendiente',
        motivo_anulacion: null,
        revisar: false,
        codigo_comprobante: codigoComprobante,
        codigo_provisional: datos.codigo_provisional ?? null,
        creado_en: timestamp,
        actualizado_en: timestamp,
      },
      items: datos.items.map((item) => ({
        id: item.id,
        usuario_id: usuarioId,
        venta_id: operacion.entidad_id,
        producto_id: item.producto_id ?? null,
        concepto: item.concepto,
        cantidad: item.cantidad,
        precio_unitario: item.precio_unitario,
        creado_en: timestamp,
        actualizado_en: timestamp,
      })),
      cuotas: cronograma.map((cuota) => ({
        id: cuotaPorNumero.get(cuota.numero)?.id,
        usuario_id: usuarioId,
        venta_id: operacion.entidad_id,
        numero: cuota.numero,
        fecha_vencimiento: cuota.fecha,
        monto: cuota.monto,
        monto_pagado: 0,
        estado: 'pendiente',
        creado_en: timestamp,
        actualizado_en: timestamp,
      })),
      abonos:
        datos.pago_inicial && pagoInicial > 0
          ? [
              {
                id: datos.pago_inicial.id,
                usuario_id: usuarioId,
                venta_id: operacion.entidad_id,
                monto: pagoInicial,
                fecha: datos.fecha,
                metodo_pago: datos.pago_inicial.metodo_pago,
                referencia: datos.pago_inicial.referencia ?? null,
                tipo: 'pago_inicial',
                revisar: false,
                codigo_comprobante: null,
                codigo_provisional: null,
                estado: 'vigente',
                motivo_anulacion: null,
                creado_en: timestamp,
                actualizado_en: timestamp,
              },
            ]
          : [],
      abonos_cuotas: [],
    },
  };
};

const procesarVentaContado = async (
  usuarioId: string,
  operacion: OperacionVentaContado,
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const datos = operacion.datos;
  // Toda venta nueva al contado exige un cliente existente del usuario (RF-05).
  const cliente = await Cliente.findOne({
    where: { id: datos.cliente_id, usuarioId },
    transaction,
  });
  if (!cliente)
    return dependenciaPendiente(operacion.id_operacion);
  const rechazoProducto = await validarProductosDeItems(
    usuarioId,
    datos.items,
    operacion.id_operacion,
    transaction,
  );
  if (rechazoProducto) return rechazoProducto;
  const idsItems = new Set(datos.items.map(({ id }) => id));
  if (idsItems.size !== datos.items.length) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'Los ítems no son coherentes',
    );
  }
  // RF-17 CA7; RN 5.2.5: el servidor recalcula el total y rechaza cualquier desborde.
  const total = datos.items.reduce((acumulado, item) => {
    const subtotal = item.cantidad * item.precio_unitario;
    if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(acumulado + subtotal))
      return Number.NaN;
    return acumulado + subtotal;
  }, 0);
  if (!Number.isSafeInteger(total)) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'La cantidad, el precio o el total exceden el máximo permitido',
    );
  }
  const existente = await Venta.findByPk(operacion.entidad_id, { transaction });
  if (existente) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'El identificador de la venta ya está en uso',
    );
  }
  const itemIds = datos.items.map(({ id }) => id);
  // R-05: verificacion por lotes para items de venta al contado
  const [itemsExistentes, pagoExistente] = await Promise.all([
    itemIds.length > 0
      ? VentaItem.findAll({ where: { id: { [Op.in]: itemIds } }, attributes: ['id'], transaction })
      : Promise.resolve([]),
    Abono.findByPk(datos.pago.id, { attributes: ['id'], transaction }),
  ]);
  if (itemsExistentes.length > 0 || pagoExistente !== null) {
    // RF-05: la respuesta es idéntica aunque el UUID pertenezca a otro usuario.
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'Uno o más identificadores de la venta ya están en uso',
    );
  }

  const ahora = new Date();
  const clienteId = datos.cliente_id;
  const codigoComprobante = await generarCodigoComprobanteDefinitivo(usuarioId, transaction);
  await Venta.create(
    {
      id: operacion.entidad_id,
      usuarioId,
      clienteId,
      modalidad: 'contado',
      total,
      fecha: datos.fecha,
      // Esquema v1: contado no tiene cronograma de cuotas.
      numeroCuotas: null,
      frecuencia: null,
      // RF-16 CA4: la venta al contado queda pagada en el acto.
      estado: 'pagada',
      revisar: false,
      codigoComprobante,
      codigoProvisional: datos.codigo_provisional ?? null,
      creadoEn: ahora,
      actualizadoEn: ahora,
    },
    { transaction },
  );
  const descontadoPorItem = await descontarStockPorItems(
    usuarioId,
    datos.items,
    ahora,
    transaction,
  );
  await VentaItem.bulkCreate(
    datos.items.map((item) => ({
      id: item.id,
      usuarioId,
      ventaId: operacion.entidad_id,
      productoId: item.producto_id ?? null,
      concepto: item.concepto,
      cantidad: item.cantidad,
      precioUnitario: item.precio_unitario,
      stockDescontado: descontadoPorItem.get(item.id) ?? null,
      creadoEn: ahora,
      actualizadoEn: ahora,
    })),
    { transaction },
  );
  // RF-16 CA4; RN 5.3.3: el pago se guarda como Abono de tipo contado, sin cuotas.
  await Abono.create(
    {
      id: datos.pago.id,
      usuarioId,
      ventaId: operacion.entidad_id,
      monto: total,
      fecha: datos.fecha,
      metodoPago: datos.pago.metodo_pago,
      referencia: datos.pago.referencia ?? null,
      tipo: 'contado',
      revisar: false,
      codigoComprobante: null,
      codigoProvisional: null,
      estado: 'vigente',
      creadoEn: ahora,
      actualizadoEn: ahora,
    },
    { transaction },
  );

  const diferencias: ResultadoOperacion['diferencias'] = [];
  if (datos.total !== total)
    diferencias.push({
      entidad: 'venta',
      entidad_id: operacion.entidad_id,
      campos: [{ campo: 'total', valor_local: datos.total, valor_servidor: total }],
    });
  const timestamp = ahora.toISOString();
  return {
    id_operacion: operacion.id_operacion,
    resultado: 'aceptada',
    resultado_original: null,
    codigo: null,
    motivo: null,
    comprobante_definitivo: codigoComprobante,
    revisar: false,
    diferencias,
    registros: {
      venta: {
        id: operacion.entidad_id,
        usuario_id: usuarioId,
        cliente_id: clienteId,
        modalidad: 'contado',
        total,
        fecha: datos.fecha,
        numero_cuotas: null,
        frecuencia: null,
        estado: 'pagada',
        motivo_anulacion: null,
        revisar: false,
        codigo_comprobante: codigoComprobante,
        codigo_provisional: datos.codigo_provisional ?? null,
        creado_en: timestamp,
        actualizado_en: timestamp,
      },
      items: datos.items.map((item) => ({
        id: item.id,
        usuario_id: usuarioId,
        venta_id: operacion.entidad_id,
        producto_id: item.producto_id ?? null,
        concepto: item.concepto,
        cantidad: item.cantidad,
        precio_unitario: item.precio_unitario,
        creado_en: timestamp,
        actualizado_en: timestamp,
      })),
      cuotas: [],
      abonos: [
        {
          id: datos.pago.id,
          usuario_id: usuarioId,
          venta_id: operacion.entidad_id,
          monto: total,
          fecha: datos.fecha,
          metodo_pago: datos.pago.metodo_pago,
          referencia: datos.pago.referencia ?? null,
          tipo: 'contado',
          revisar: false,
          codigo_comprobante: null,
          codigo_provisional: null,
          estado: 'vigente',
          motivo_anulacion: null,
          creado_en: timestamp,
          actualizado_en: timestamp,
        },
      ],
      abonos_cuotas: [],
    },
  };
};

export const fechaActualEnZona = (zonaHoraria: string): string => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zonaHoraria,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const obtener = (tipo: Intl.DateTimeFormatPartTypes): string =>
    partes.find((parte) => parte.type === tipo)?.value ?? '';
  return `${obtener('year')}-${obtener('month')}-${obtener('day')}`;
};

const serializarCuota = (cuota: Cuota) => ({
  id: cuota.id,
  usuario_id: cuota.usuarioId,
  venta_id: cuota.ventaId,
  numero: cuota.numero,
  fecha_vencimiento: cuota.fechaVencimiento,
  monto: Number(cuota.monto),
  monto_pagado: Number(cuota.montoPagado),
  estado: cuota.estado,
  creado_en: cuota.creadoEn.toISOString(),
  actualizado_en: cuota.actualizadoEn.toISOString(),
});

const serializarVenta = (venta: Venta) => ({
  id: venta.id,
  usuario_id: venta.usuarioId,
  cliente_id: venta.clienteId,
  modalidad: venta.modalidad,
  total: Number(venta.total),
  fecha: venta.fecha,
  numero_cuotas: venta.numeroCuotas,
  frecuencia: venta.frecuencia,
  estado: venta.estado,
  motivo_anulacion: venta.motivoAnulacion,
  revisar: venta.revisar,
  codigo_comprobante: venta.codigoComprobante,
  codigo_provisional: venta.codigoProvisional,
  creado_en: venta.creadoEn.toISOString(),
  actualizado_en: venta.actualizadoEn.toISOString(),
});

const serializarAbono = (abono: Abono) => ({
  id: abono.id,
  usuario_id: abono.usuarioId,
  venta_id: abono.ventaId,
  monto: Number(abono.monto),
  fecha: abono.fecha,
  metodo_pago: abono.metodoPago,
  referencia: abono.referencia,
  tipo: abono.tipo,
  revisar: abono.revisar,
  codigo_comprobante: abono.codigoComprobante,
  codigo_provisional: abono.codigoProvisional,
  estado: abono.estado,
  motivo_anulacion: abono.motivoAnulacion,
  creado_en: abono.creadoEn.toISOString(),
  actualizado_en: abono.actualizadoEn.toISOString(),
});

const serializarAbonoCuota = (aplicacion: AbonoCuota) => ({
  id: aplicacion.id,
  usuario_id: aplicacion.usuarioId,
  venta_id: aplicacion.ventaId,
  abono_id: aplicacion.abonoId,
  cuota_id: aplicacion.cuotaId,
  monto_aplicado: Number(aplicacion.montoAplicado),
  creado_en: aplicacion.creadoEn.toISOString(),
  actualizado_en: aplicacion.actualizadoEn.toISOString(),
});

const obtenerRecordatoriosPorCuotas = async (
  usuarioId: string,
  cuotaIds: string[],
  transaction: Transaction,
) => {
  if (cuotaIds.length === 0) return [];
  return obtenerBaseDatos().query(
    `SELECT id, usuario_id, cuota_id,
       to_char(fecha_envio AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS fecha_envio,
       canal, estado,
       to_char(creado_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS creado_en,
       to_char(actualizado_en AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS actualizado_en
     FROM recordatorios WHERE usuario_id = :usuarioId AND cuota_id IN (:cuotaIds)`,
    { replacements: { usuarioId, cuotaIds }, type: QueryTypes.SELECT, transaction },
  );
};

// RF-21 CA1-CA5 / RF-44 CA3: anula una venta, sus abonos vigentes y cancela recordatorios.
const procesarVentaAnular = async (
  usuarioId: string,
  operacion: Extract<PushSyncEntrada['operaciones'][number], { tipo: 'venta.anular' }>,
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const venta = await Venta.findOne({
    where: { id: operacion.entidad_id, usuarioId },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!venta) {
    return resultadoRechazado(
      operacion.id_operacion,
      'registro_inexistente',
      'La venta no está disponible',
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
  const abonos = await Abono.findAll({
    where: { ventaId: venta.id, usuarioId },
    order: [['creadoEn', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const cuotaIds = cuotas.map((c) => c.id);

  if (venta.estado === 'anulada') {
    const recordatorios = await obtenerRecordatoriosPorCuotas(usuarioId, cuotaIds, transaction);
    return {
      id_operacion: operacion.id_operacion,
      resultado: 'aceptada',
      resultado_original: null,
      codigo: 'ya_anulada',
      motivo: null,
      comprobante_definitivo: null,
      revisar: false,
      registros: {
        venta: serializarVenta(venta),
        cuotas: cuotas.map(serializarCuota),
        abonos: abonos.map(serializarAbono),
        recordatorios,
      },
      diferencias: [],
    };
  }

  const ahora = new Date();
  venta.estado = 'anulada';
  venta.motivoAnulacion = operacion.datos.motivo;
  venta.actualizadoEn = ahora;
  await venta.save({ transaction });
  const itemsVenta = await VentaItem.findAll({
    attributes: ['productoId', 'stockDescontado'],
    where: { usuarioId, ventaId: venta.id },
    transaction,
  });
  await ajustarStockProductos(
    usuarioId,
    itemsVenta
      .filter(
        (item) =>
          item.productoId !== null &&
          item.stockDescontado !== null &&
          item.stockDescontado > 0,
      )
      .map((item) => ({
        producto_id: item.productoId as string,
        cantidad: item.stockDescontado as number,
      })),
    'devolver',
    ahora,
    transaction,
  );

  for (const abono of abonos) {
    if (abono.estado === 'vigente') {
      abono.estado = 'anulado';
      abono.motivoAnulacion = operacion.datos.motivo;
      abono.actualizadoEn = ahora;
      await abono.save({ transaction });
    }
  }

  await AbonoCuota.destroy({ where: { usuarioId, ventaId: venta.id }, transaction });
  for (const cuota of cuotas) {
    cuota.montoPagado = 0;
    cuota.estado = 'pendiente';
    cuota.actualizadoEn = ahora;
    await cuota.save({ transaction });
  }

  if (cuotaIds.length > 0) {
    await obtenerBaseDatos().query(
      `UPDATE recordatorios SET estado='cancelado', actualizado_en=:ahora
       WHERE usuario_id=:usuarioId AND estado='pendiente' AND cuota_id IN (:cuotaIds)`,
      { replacements: { ahora, usuarioId, cuotaIds }, transaction },
    );
  }

  const recordatorios = await obtenerRecordatoriosPorCuotas(usuarioId, cuotaIds, transaction);

  return {
    id_operacion: operacion.id_operacion,
    resultado: 'aceptada',
    resultado_original: null,
    codigo: null,
    motivo: null,
    comprobante_definitivo: null,
    revisar: false,
    registros: {
      venta: serializarVenta(venta),
      cuotas: cuotas.map(serializarCuota),
      abonos: abonos.map(serializarAbono),
      recordatorios,
    },
    diferencias: [],
  };
};

// RF-27 CA1-CA5 / RN 5.3.6: anula un abono tipo «abono» y recalcula cuotas y saldo.
const procesarAbonoAnular = async (
  usuarioId: string,
  operacion: Extract<PushSyncEntrada['operaciones'][number], { tipo: 'abono.anular' }>,
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const abono = await Abono.findOne({
    where: { id: operacion.entidad_id, usuarioId },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!abono) {
    return resultadoRechazado(
      operacion.id_operacion,
      'registro_inexistente',
      'El abono no está disponible',
    );
  }
  if (abono.tipo !== 'abono') {
    return resultadoRechazado(
      operacion.id_operacion,
      'abono_no_anulable',
      'Solo se pueden anular abonos a cuotas',
    );
  }

  const venta = await Venta.findOne({
    where: { id: abono.ventaId, usuarioId },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!venta) {
    return resultadoRechazado(
      operacion.id_operacion,
      'registro_inexistente',
      'La venta no está disponible',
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

  if (abono.estado === 'anulado') {
    const aplicacionesExistentes = await AbonoCuota.findAll({
      where: { ventaId: venta.id, usuarioId },
      transaction,
    });
    return {
      id_operacion: operacion.id_operacion,
      resultado: 'aceptada',
      resultado_original: null,
      codigo: 'ya_anulada',
      motivo: null,
      comprobante_definitivo: null,
      revisar: false,
      registros: {
        abono: serializarAbono(abono),
        venta: serializarVenta(venta),
        cuotas: cuotas.map(serializarCuota),
        abonos_cuotas: aplicacionesExistentes.map(serializarAbonoCuota),
      },
      diferencias: [],
    };
  }

  if (venta.estado === 'anulada') {
    return resultadoRechazado(operacion.id_operacion, 'venta_anulada', 'La venta está anulada');
  }

  const ahora = new Date();
  abono.estado = 'anulado';
  abono.motivoAnulacion = operacion.datos.motivo;
  abono.actualizadoEn = ahora;
  await abono.save({ transaction });

  await AbonoCuota.destroy({ where: { ventaId: venta.id, usuarioId }, transaction });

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

  const nuevasAplicaciones: AbonoCuota[] = [];
  for (const vigente of abonosVigentes) {
    let restante = Number(vigente.monto);
    for (const cuota of cuotas) {
      const pendiente = Number(cuota.monto) - Number(cuota.montoPagado);
      if (pendiente <= 0 || restante <= 0) continue;
      const montoAplicado = Math.min(pendiente, restante);
      nuevasAplicaciones.push(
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
        ),
      );
      cuota.montoPagado = Number(cuota.montoPagado) + montoAplicado;
      restante -= montoAplicado;
    }
  }

  const usuario = await Usuario.findByPk(usuarioId, { transaction });
  if (!usuario) throw new Error('usuario_no_disponible');
  const hoy = fechaActualEnZona(usuario.zonaHoraria);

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

  return {
    id_operacion: operacion.id_operacion,
    resultado: 'aceptada',
    resultado_original: null,
    codigo: null,
    motivo: null,
    comprobante_definitivo: null,
    revisar: false,
    registros: {
      abono: serializarAbono(abono),
      venta: serializarVenta(venta),
      cuotas: cuotas.map(serializarCuota),
      abonos_cuotas: nuevasAplicaciones.map(serializarAbonoCuota),
    },
    diferencias: [],
  };
};

const procesarAbono = async (
  usuarioId: string,
  operacion: Extract<PushSyncEntrada['operaciones'][number], { tipo: 'abono.crear' }>,
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const datos = operacion.datos;
  // RNF-08; RF-23: se bloquea la venta antes de calcular saldo y distribuir el abono.
  const venta = await Venta.findOne({
    where: { id: datos.venta_id, usuarioId },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!venta) {
    return dependenciaPendiente(operacion.id_operacion);
  }
  if (venta.estado === 'anulada') {
    return resultadoRechazado(operacion.id_operacion, 'venta_anulada', 'La venta está anulada');
  }
  if (venta.modalidad !== 'credito') {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'La venta no admite abonos',
    );
  }
  const abonoExistente = await Abono.findByPk(operacion.entidad_id, { transaction });
  if (abonoExistente) {
    // RF-05: no se revela si el UUID pertenece a otro usuario.
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'El identificador del abono ya está en uso',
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
  // RF-24 CA1: el pago inicial también es un abono vigente.
  const totalPagado = abonosVigentes.reduce((total, abono) => total + Number(abono.monto), 0);
  const saldo = Math.max(0, Number(venta.total) - totalPagado);
  if (saldo === 0) {
    return resultadoRechazado(
      operacion.id_operacion,
      'datos_invalidos',
      'La venta no tiene saldo pendiente',
    );
  }

  // RN 5.6.9: el conflicto de sobrepago nacido offline se acepta y queda para revisión.
  const revisar = datos.monto > saldo;
  const ahora = new Date();
  const codigoComprobante = await generarCodigoComprobanteDefinitivo(usuarioId, transaction);
  const abono = await Abono.create(
    {
      id: operacion.entidad_id,
      usuarioId,
      ventaId: venta.id,
      monto: datos.monto,
      fecha: datos.fecha,
      metodoPago: datos.metodo_pago,
      referencia: datos.referencia ?? null,
      tipo: 'abono',
      revisar,
      codigoComprobante,
      codigoProvisional: datos.codigo_provisional ?? null,
      estado: 'vigente',
      creadoEn: ahora,
      actualizadoEn: ahora,
    },
    { transaction },
  );

  let restante = Math.min(datos.monto, saldo);
  const aplicaciones: AbonoCuota[] = [];
  for (const cuota of cuotas) {
    const pendiente = Number(cuota.monto) - Number(cuota.montoPagado);
    if (pendiente <= 0 || restante <= 0) continue;
    const montoAplicado = Math.min(pendiente, restante);
    aplicaciones.push(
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
      ),
    );
    cuota.montoPagado = Number(cuota.montoPagado) + montoAplicado;
    restante -= montoAplicado;
  }

  const usuario = await Usuario.findByPk(usuarioId, { transaction });
  if (!usuario) throw new Error('usuario_no_disponible');
  const hoy = fechaActualEnZona(usuario.zonaHoraria);
  for (const cuota of cuotas) {
    // RF-24 CA2/CA5/CA6: vencida prevalece si no está totalmente pagada.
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

  const saldoFinal = Math.max(0, saldo - datos.monto);
  const hayVencida = cuotas.some((cuota) => cuota.estado === 'vencida');
  venta.estado =
    saldoFinal === 0
      ? 'pagada'
      : hayVencida
        ? 'vencida'
        : totalPagado + datos.monto > 0
          ? 'abonada'
          : 'pendiente';
  venta.revisar = venta.revisar || revisar;
  venta.actualizadoEn = ahora;
  await venta.save({ transaction });
  if (saldoFinal === 0) {
    // RF-24 CA4: al cubrir la deuda no quedan recordatorios pendientes.
    await obtenerBaseDatos().query(
      `UPDATE recordatorios SET estado='cancelado', actualizado_en=:ahora
       WHERE usuario_id=:usuarioId AND estado='pendiente'
         AND cuota_id IN (SELECT id FROM cuotas WHERE venta_id=:ventaId AND usuario_id=:usuarioId)`,
      { replacements: { ahora, usuarioId, ventaId: venta.id }, transaction },
    );
  }

  const serializadoAbono = {
    id: abono.id,
    usuario_id: usuarioId,
    venta_id: venta.id,
    monto: datos.monto,
    fecha: datos.fecha,
    metodo_pago: datos.metodo_pago,
    referencia: datos.referencia ?? null,
    tipo: 'abono',
    revisar,
    codigo_comprobante: codigoComprobante,
    codigo_provisional: datos.codigo_provisional ?? null,
    estado: 'vigente',
    motivo_anulacion: null,
    creado_en: ahora.toISOString(),
    actualizado_en: ahora.toISOString(),
  };
  return {
    id_operacion: operacion.id_operacion,
    resultado: 'aceptada',
    resultado_original: null,
    codigo: null,
    motivo: null,
    comprobante_definitivo: codigoComprobante,
    revisar,
    registros: {
      abono: serializadoAbono,
      venta: {
        id: venta.id,
        usuario_id: usuarioId,
        cliente_id: venta.clienteId,
        modalidad: venta.modalidad,
        total: Number(venta.total),
        fecha: venta.fecha,
        numero_cuotas: venta.numeroCuotas,
        frecuencia: venta.frecuencia,
        estado: venta.estado,
        motivo_anulacion: null,
        revisar: venta.revisar,
        codigo_comprobante: venta.codigoComprobante,
        codigo_provisional: venta.codigoProvisional,
        creado_en: venta.creadoEn.toISOString(),
        actualizado_en: ahora.toISOString(),
      },
      cuotas: cuotas.map(serializarCuota),
      abonos_cuotas: aplicaciones.map((aplicacion) => ({
        id: aplicacion.id,
        usuario_id: aplicacion.usuarioId,
        venta_id: aplicacion.ventaId,
        abono_id: aplicacion.abonoId,
        cuota_id: aplicacion.cuotaId,
        monto_aplicado: Number(aplicacion.montoAplicado),
        creado_en: aplicacion.creadoEn.toISOString(),
        actualizado_en: aplicacion.actualizadoEn.toISOString(),
      })),
    },
    diferencias: [],
  };
};

const normalizarParaHash = (valor: unknown): unknown => {
  if (Array.isArray(valor)) {
    return valor.map(normalizarParaHash);
  }
  if (valor !== null && typeof valor === 'object') {
    const ordenado: Record<string, unknown> = {};
    for (const clave of Object.keys(valor).sort()) {
      const val = (valor as Record<string, unknown>)[clave];
      if (val !== undefined) {
        ordenado[clave] = normalizarParaHash(val);
      }
    }
    return ordenado;
  }
  return valor;
};

// P0.3: hash SHA-256 canónico del contenido de negocio (excluye metadatos de transporte/reintento).
export const calcularPayloadHash = (operacion: {
  tipo: string;
  entidad_id: string;
  datos: unknown;
}): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        tipo: operacion.tipo,
        entidad_id: operacion.entidad_id,
        datos: normalizarParaHash(operacion.datos),
      }),
    )
    .digest('hex');

const procesarOperacion = async (
  usuarioId: string,
  dispositivoId: string,
  operacion: PushSyncEntrada['operaciones'][number],
  transaction: Transaction,
  opciones: { esPreCorteCesion?: boolean | undefined; modoConciliacion?: 'normal' | 'tardia' | undefined } = {},
): Promise<ResultadoOperacion> => {
  const payloadHash = calcularPayloadHash(operacion);
  const existente = await OperacionSync.findByPk(operacion.id_operacion, { transaction });
  if (existente) {
    if (existente.usuarioId !== usuarioId) {
      return resultadoRechazado(
        operacion.id_operacion,
        'registro_inexistente',
        'La operación no está disponible',
      );
    }
    if (existente.payloadHash !== payloadHash) {
      return resultadoRechazado(
        operacion.id_operacion,
        'conflicto_idempotencia',
        'El identificador de operación ya fue usado con datos distintos',
      );
    }
    const original = existente.respuesta as ResultadoOperacion;
    return {
      ...original,
      resultado: 'duplicada',
      resultado_original: original.resultado as 'aceptada' | 'rechazada',
    };
  }

  const esOperacionProtegida =
    operacion.tipo !== 'cliente.crear' ||
    (operacion.datos.limite_credito !== null && operacion.datos.limite_credito !== undefined);

  if (esOperacionProtegida && opciones.modoConciliacion !== 'tardia') {
    try {
      await validarControlOperacionMovil(
        usuarioId,
        dispositivoId,
        { esPreCorteCesion: Boolean(opciones.esPreCorteCesion) },
        transaction,
      );
    } catch (error) {
      if (error instanceof ErrorControlOperaciones) {
        return resultadoRechazado(operacion.id_operacion, error.codigo, error.mensaje);
      }
      throw error;
    }
  }

  if (operacion.tipo === 'egreso.crear') {
    const yaExisteEgreso = await Egreso.findByPk(operacion.entidad_id, { transaction });
    let respuesta: ResultadoOperacion;
    if (yaExisteEgreso) {
      respuesta =
        yaExisteEgreso.usuarioId === usuarioId
          ? resultadoRechazado(
              operacion.id_operacion,
              'datos_invalidos',
              'El identificador del egreso ya está en uso',
            )
          : resultadoRechazado(
              operacion.id_operacion,
              'registro_inexistente',
              'El egreso no está disponible',
            );
    } else {
      const ahora = new Date();
      const egreso = await Egreso.create(
        {
          id: operacion.entidad_id,
          usuarioId,
          tipo: operacion.datos.tipo,
          concepto: operacion.datos.concepto,
          monto: operacion.datos.monto,
          fecha: operacion.datos.fecha,
          estado: 'vigente',
          motivoAnulacion: null,
          creadoEn: ahora,
          actualizadoEn: ahora,
        },
        { transaction },
      );
      respuesta = {
        id_operacion: operacion.id_operacion,
        resultado: 'aceptada',
        resultado_original: null,
        codigo: null,
        motivo: null,
        comprobante_definitivo: null,
        revisar: false,
        registros: { egreso: serializarEgreso(egreso) },
        diferencias: [],
      };
    }
    await OperacionSync.create(
      {
        idOperacion: operacion.id_operacion,
        usuarioId,
        dispositivoId,
        tipo: operacion.tipo,
        entidadId: operacion.entidad_id,
        fechaRecibida: new Date(),
        resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
        respuesta,
        payloadHash,
      },
      { transaction },
    );
    return respuesta;
  }

  if (operacion.tipo === 'egreso.anular') {
    const egreso = await Egreso.findOne({
      where: { id: operacion.entidad_id, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    let respuesta: ResultadoOperacion;
    if (!egreso) {
      respuesta = resultadoRechazado(
        operacion.id_operacion,
        'registro_inexistente',
        'El egreso no está disponible',
      );
    } else if (egreso.estado === 'anulado') {
      respuesta = {
        id_operacion: operacion.id_operacion,
        resultado: 'aceptada',
        resultado_original: null,
        codigo: 'ya_anulada',
        motivo: null,
        comprobante_definitivo: null,
        revisar: false,
        registros: { egreso: serializarEgreso(egreso) },
        diferencias: [],
      };
    } else {
      const ahora = new Date();
      egreso.estado = 'anulado';
      egreso.motivoAnulacion = operacion.datos.motivo;
      egreso.actualizadoEn = ahora;
      await egreso.save({ transaction });
      respuesta = {
        id_operacion: operacion.id_operacion,
        resultado: 'aceptada',
        resultado_original: null,
        codigo: null,
        motivo: null,
        comprobante_definitivo: null,
        revisar: false,
        registros: { egreso: serializarEgreso(egreso) },
        diferencias: [],
      };
    }
    await OperacionSync.create(
      {
        idOperacion: operacion.id_operacion,
        usuarioId,
        dispositivoId,
        tipo: operacion.tipo,
        entidadId: operacion.entidad_id,
        fechaRecibida: new Date(),
        resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
        respuesta,
        payloadHash,
      },
      { transaction },
    );
    return respuesta;
  }

  if (operacion.tipo === 'venta.crear') {
    // RF-16/RF-17: se despacha por modalidad conservando el flujo de crédito.
    const base = { id_operacion: operacion.id_operacion, entidad_id: operacion.entidad_id };
    const respuesta =
      operacion.datos.modalidad === 'contado'
        ? await procesarVentaContado(
            usuarioId,
            { ...base, datos: operacion.datos },
            transaction,
          )
        : await procesarVentaCredito(
            usuarioId,
            { ...base, datos: operacion.datos },
            transaction,
          );
    if (respuesta.resultado === 'reintentar') return respuesta;
    await OperacionSync.create(
      {
        idOperacion: operacion.id_operacion,
        usuarioId,
        dispositivoId,
        tipo: operacion.tipo,
        entidadId: operacion.entidad_id,
        fechaRecibida: new Date(),
        resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
        respuesta,
        payloadHash,
      },
      { transaction },
    );
    return respuesta;
  }

  if (operacion.tipo === 'abono.crear') {
    const respuesta = await procesarAbono(usuarioId, operacion, transaction);
    if (respuesta.resultado === 'reintentar') return respuesta;
    await OperacionSync.create(
      {
        idOperacion: operacion.id_operacion,
        usuarioId,
        dispositivoId,
        tipo: operacion.tipo,
        entidadId: operacion.entidad_id,
        fechaRecibida: new Date(),
        resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
        respuesta,
        payloadHash,
      },
      { transaction },
    );
    return respuesta;
  }

  if (operacion.tipo === 'venta.anular') {
    const respuesta = await procesarVentaAnular(usuarioId, operacion, transaction);
    await OperacionSync.create(
      {
        idOperacion: operacion.id_operacion,
        usuarioId,
        dispositivoId,
        tipo: operacion.tipo,
        entidadId: operacion.entidad_id,
        fechaRecibida: new Date(),
        resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
        respuesta,
        payloadHash,
      },
      { transaction },
    );
    return respuesta;
  }

  if (operacion.tipo === 'abono.anular') {
    const respuesta = await procesarAbonoAnular(usuarioId, operacion, transaction);
    await OperacionSync.create(
      {
        idOperacion: operacion.id_operacion,
        usuarioId,
        dispositivoId,
        tipo: operacion.tipo,
        entidadId: operacion.entidad_id,
        fechaRecibida: new Date(),
        resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
        respuesta,
        payloadHash,
      },
      { transaction },
    );
    return respuesta;
  }

  const yaExiste = await Cliente.findOne({ where: { id: operacion.entidad_id }, transaction });
  let respuesta: ResultadoOperacion;
  if (yaExiste) {
    // Esquema v1: una referencia ajena se trata como inexistente; no se revela su existencia.
    respuesta =
      yaExiste.usuarioId === usuarioId
        ? resultadoRechazado(
            operacion.id_operacion,
            'datos_invalidos',
            'El identificador del cliente ya está en uso',
          )
        : resultadoRechazado(
            operacion.id_operacion,
            'registro_inexistente',
            'El cliente no está disponible',
          );
  } else {
    const cliente = await Cliente.create(
      {
        id: operacion.entidad_id,
        usuarioId,
        nombre: operacion.datos.nombre,
        telefono: operacion.datos.telefono,
        direccion: operacion.datos.direccion ?? null,
        notas: operacion.datos.notas ?? null,
        limiteCredito: operacion.datos.limite_credito ?? null,
      },
      { transaction },
    );
    respuesta = {
      id_operacion: operacion.id_operacion,
      resultado: 'aceptada',
      resultado_original: null,
      codigo: null,
      motivo: null,
      comprobante_definitivo: null,
      revisar: false,
      registros: { cliente: serializarCliente(cliente) },
      diferencias: [],
    };
  }
  await OperacionSync.create(
    {
      idOperacion: operacion.id_operacion,
      usuarioId,
      dispositivoId,
      tipo: operacion.tipo,
      entidadId: operacion.entidad_id,
      fechaRecibida: new Date(),
      resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
      respuesta,
      payloadHash,
    },
    { transaction },
  );
  return respuesta;
};

export const pushClientes = async (
  usuarioId: string,
  dispositivoId: string,
  entrada: PushSyncEntrada,
) => {
  if (entrada.dispositivo_id !== dispositivoId) throw new Error('sesion_revocada');
  const resultados: ResultadoOperacion[] = [];
  const baseDatos = obtenerBaseDatos();
  const opciones = {
    esPreCorteCesion: entrada.pre_corte_cesion,
    modoConciliacion: entrada.modo_conciliacion,
  };
  for (const operacion of entrada.operaciones) {
    try {
      resultados.push(
        await baseDatos.transaction((transaction) =>
          procesarOperacion(usuarioId, dispositivoId, operacion, transaction, opciones),
        ),
      );
    } catch (error) {
      if (!(error instanceof UniqueConstraintError)) throw error;
      // RF-48 CA2-CA3: una carrera puede ganar entre la lectura y el INSERT. La
      // transacción perdedora se reabre para devolver la respuesta ya persistida.
      resultados.push(
        await baseDatos.transaction((transaction) =>
          procesarOperacion(usuarioId, dispositivoId, operacion, transaction, opciones),
        ),
      );
    }
  }
  return { resultados };
};

type TipoEntidadCambio =
  | 'clientes'
  | 'ventas'
  | 'items'
  | 'cuotas'
  | 'abonos'
  | 'abonos_cuotas'
  | 'egresos'
  | 'recordatorios'
  | 'config_recordatorios'
  | 'productos';
type UltimaTerna = { actualizadoEn: string; tipoEntidad: TipoEntidadCambio; id: string };
type Cursor = {
  version: 1;
  usuarioId: string;
  snapshot: string;
  ultimo: UltimaTerna | null;
  confirmado: boolean;
};

const firmarCursor = (cursor: Cursor): string => {
  const datos = Buffer.from(JSON.stringify(cursor)).toString('base64url');
  const firma = createHmac('sha256', obtenerSecretoCursorSync()).update(datos).digest('base64url');
  return `${datos}.${firma}`;
};

const leerCursor = (valor: string, usuarioId: string): Cursor => {
  const partes = valor.split('.');
  const [datos, firma] = partes;
  if (partes.length !== 2 || !datos || !firma) throw new Error('cursor_invalido');
  const esperada = createHmac('sha256', obtenerSecretoCursorSync()).update(datos).digest();
  const recibida = Buffer.from(firma, 'base64url');
  if (
    recibida.toString('base64url') !== firma ||
    esperada.length !== recibida.length ||
    !timingSafeEqual(esperada, recibida)
  )
    throw new Error('cursor_invalido');
  const cursor = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8')) as Cursor;
  if (
    cursor.version !== 1 ||
    cursor.usuarioId !== usuarioId ||
    !cursor.snapshot ||
    typeof cursor.confirmado !== 'boolean' ||
    (cursor.ultimo !== null &&
      (!['clientes', 'ventas', 'items', 'cuotas', 'abonos', 'abonos_cuotas', 'egresos', 'recordatorios', 'config_recordatorios', 'productos'].includes(
        cursor.ultimo.tipoEntidad,
      ) ||
        !cursor.ultimo.id ||
        !cursor.ultimo.actualizadoEn))
  ) {
    throw new Error('cursor_invalido');
  }
  return cursor;
};

type CambioFila = {
  id: string;
  tipo_entidad: TipoEntidadCambio;
  actualizado_en: string;
  registro: Record<string, unknown>;
};

const FORMATO_TIMESTAMP = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

const obtenerSnapshot = async (): Promise<string> => {
  const [fila] = await obtenerBaseDatos().query<{ snapshot: string }>(
    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}) AS snapshot`,
    { type: QueryTypes.SELECT },
  );
  if (!fila) throw new Error('snapshot_no_disponible');
  return fila.snapshot;
};

export const obtenerCambiosClientes = async (
  usuarioId: string,
  desde: string | undefined,
  limite: number,
) => {
  const base: Cursor = desde
    ? leerCursor(desde, usuarioId)
    : { version: 1, usuarioId, snapshot: await obtenerSnapshot(), ultimo: null, confirmado: false };
  // Contrato §3: un cursor confirmado inicia un ciclo con nuevo snapshot; las páginas
  // intermedias conservan el snapshot fijado en la primera página.
  const cursor: Cursor = base.confirmado
    ? { ...base, snapshot: await obtenerSnapshot(), confirmado: false }
    : base;
  // R-04 / FASE 2: Top-N pushdown por rama usando *_cursor_idx + materializacion tardia (<= limite+1 filas)
  const filtroBase = cursor.ultimo
    ? 'usuario_id=:usuarioId AND actualizado_en >= CAST(:ultimoActualizado AS timestamptz) AND actualizado_en <= CAST(:snapshot AS timestamptz)'
    : 'usuario_id=:usuarioId AND actualizado_en <= CAST(:snapshot AS timestamptz)';
  const filtroDesempate = (orden: number) =>
    cursor.ultimo
      ? `AND (actualizado_en, ${orden}, id) > (
          CAST(:ultimoActualizado AS timestamptz),
          CASE :ultimoTipo WHEN 'clientes' THEN 1 WHEN 'ventas' THEN 2 WHEN 'items' THEN 3
            WHEN 'cuotas' THEN 4 WHEN 'abonos' THEN 5 WHEN 'abonos_cuotas' THEN 6
            WHEN 'egresos' THEN 7 WHEN 'recordatorios' THEN 8 WHEN 'config_recordatorios' THEN 9 ELSE 10 END,
          CAST(:ultimoId AS uuid))`
      : '';
  // PostgreSQL conserva microsegundos y JavaScript Date no. El cursor y la comparación
  // usan texto UTC de seis decimales para no repetir ni saltar la fila límite.
  const filas = await obtenerBaseDatos().query<CambioFila>(
    `WITH claves AS (
       (SELECT id, actualizado_en, 'clientes'::text AS tipo_entidad, 1 AS orden FROM clientes WHERE ${filtroBase} ${filtroDesempate(1)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'ventas', 2 FROM ventas WHERE ${filtroBase} ${filtroDesempate(2)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'items', 3 FROM venta_items WHERE ${filtroBase} ${filtroDesempate(3)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'cuotas', 4 FROM cuotas WHERE ${filtroBase} ${filtroDesempate(4)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'abonos', 5 FROM abonos WHERE ${filtroBase} ${filtroDesempate(5)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'abonos_cuotas', 6 FROM abonos_cuotas WHERE ${filtroBase} ${filtroDesempate(6)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'egresos', 7 FROM egresos WHERE ${filtroBase} ${filtroDesempate(7)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'recordatorios', 8 FROM recordatorios WHERE ${filtroBase} ${filtroDesempate(8)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'config_recordatorios', 9 FROM config_recordatorios WHERE ${filtroBase} ${filtroDesempate(9)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
       UNION ALL
       (SELECT id, actualizado_en, 'productos', 10 FROM productos WHERE ${filtroBase} ${filtroDesempate(10)} ORDER BY actualizado_en ASC, id ASC LIMIT :limite)
     ),
     pagina AS (
       SELECT id, actualizado_en, tipo_entidad, orden
       FROM claves
       ORDER BY actualizado_en ASC, orden ASC, id ASC
       LIMIT :limite
     )
     SELECT
       p.id,
       p.tipo_entidad,
       to_char(p.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}) AS actualizado_en,
       CASE p.tipo_entidad
         WHEN 'clientes' THEN (
           SELECT jsonb_build_object('id',c.id,'usuario_id',c.usuario_id,'nombre',c.nombre,'telefono',c.telefono,
             'direccion',c.direccion,'notas',c.notas,'recordatorios_activos',c.recordatorios_activos,
             'limite_credito',c.limite_credito,
             'creado_en',to_char(c.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(c.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM clientes c WHERE c.id = p.id
         )
         WHEN 'ventas' THEN (
           SELECT jsonb_build_object('id',v.id,'usuario_id',v.usuario_id,'cliente_id',v.cliente_id,'modalidad',v.modalidad,
             'total',v.total,'fecha',v.fecha,'numero_cuotas',v.numero_cuotas,'frecuencia',v.frecuencia,'estado',v.estado,
             'motivo_anulacion',v.motivo_anulacion,'revisar',v.revisar,'codigo_comprobante',v.codigo_comprobante,
             'codigo_provisional',v.codigo_provisional,'creado_en',to_char(v.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(v.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM ventas v WHERE v.id = p.id
         )
         WHEN 'items' THEN (
           SELECT jsonb_build_object('id',i.id,'usuario_id',i.usuario_id,'venta_id',i.venta_id,'producto_id',i.producto_id,
             'concepto',i.concepto,'cantidad',i.cantidad,'precio_unitario',i.precio_unitario,
             'creado_en',to_char(i.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(i.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM venta_items i WHERE i.id = p.id
         )
         WHEN 'cuotas' THEN (
           SELECT jsonb_build_object('id',q.id,'usuario_id',q.usuario_id,'venta_id',q.venta_id,'numero',q.numero,
             'fecha_vencimiento',q.fecha_vencimiento,'monto',q.monto,'monto_pagado',q.monto_pagado,'estado',q.estado,
             'creado_en',to_char(q.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(q.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM cuotas q WHERE q.id = p.id
         )
         WHEN 'abonos' THEN (
           SELECT jsonb_build_object('id',a.id,'usuario_id',a.usuario_id,'venta_id',a.venta_id,'monto',a.monto,'fecha',a.fecha,
             'metodo_pago',a.metodo_pago,'referencia',a.referencia,'tipo',a.tipo,'revisar',a.revisar,
             'codigo_comprobante',a.codigo_comprobante,'codigo_provisional',a.codigo_provisional,
             'comprobante_imagen_url',CASE WHEN a.comprobante_imagen_clave IS NOT NULL OR a.comprobante_imagen_url IS NOT NULL THEN '/api/v1/abonos/' || a.id || '/comprobante-imagen' ELSE NULL END,
             'estado',a.estado,'motivo_anulacion',a.motivo_anulacion,
             'creado_en',to_char(a.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(a.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM abonos a WHERE a.id = p.id
         )
         WHEN 'abonos_cuotas' THEN (
           SELECT jsonb_build_object('id',ac.id,'usuario_id',ac.usuario_id,'venta_id',ac.venta_id,'abono_id',ac.abono_id,
             'cuota_id',ac.cuota_id,'monto_aplicado',ac.monto_aplicado,
             'creado_en',to_char(ac.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(ac.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM abonos_cuotas ac WHERE ac.id = p.id
         )
         WHEN 'egresos' THEN (
           SELECT jsonb_build_object('id',e.id,'usuario_id',e.usuario_id,'tipo',e.tipo,'concepto',e.concepto,
             'monto',e.monto,'fecha',e.fecha,'estado',e.estado,'motivo_anulacion',e.motivo_anulacion,
             'creado_en',to_char(e.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(e.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM egresos e WHERE e.id = p.id
         )
         WHEN 'recordatorios' THEN (
           SELECT jsonb_build_object('id',r.id,'usuario_id',r.usuario_id,'cuota_id',r.cuota_id,
             'fecha_envio',to_char(r.fecha_envio AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'canal',r.canal,'estado',r.estado,
             'creado_en',to_char(r.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(r.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM recordatorios r WHERE r.id = p.id
         )
         WHEN 'config_recordatorios' THEN (
           SELECT jsonb_build_object('id',cr.id,'usuario_id',cr.usuario_id,'dias_antes',cr.dias_antes,
             'aviso_dia_vencimiento',cr.aviso_dia_vencimiento,'frecuencia_mora',cr.frecuencia_mora,
             'max_recordatorios',cr.max_recordatorios,'hora_envio',to_char(cr.hora_envio, 'HH24:MI'),
             'plantilla_mensaje',cr.plantilla_mensaje,
             'creado_en',to_char(cr.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(cr.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM config_recordatorios cr WHERE cr.id = p.id
         )
         ELSE (
           SELECT jsonb_build_object('id',pr.id,'usuario_id',pr.usuario_id,'codigo',pr.codigo,'nombre',pr.nombre,'precio',pr.precio,
             'precio_costo',pr.precio_costo,'categoria',pr.categoria,'activo',pr.activo,'imagen_url',pr.imagen_url,
             'stock',pr.stock,'stock_minimo',pr.stock_minimo,
             'creado_en',to_char(pr.creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
             'actualizado_en',to_char(pr.actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
           FROM productos pr WHERE pr.id = p.id
         )
       END AS registro
     FROM pagina p
     ORDER BY p.actualizado_en ASC, p.orden ASC, p.id ASC`,
    {
      replacements: {
        usuarioId,
        snapshot: cursor.snapshot,
        ...(cursor.ultimo
          ? {
              ultimoActualizado: cursor.ultimo.actualizadoEn,
              ultimoTipo: cursor.ultimo.tipoEntidad,
              ultimoId: cursor.ultimo.id,
            }
          : {}),
        limite: limite + 1,
      },
      type: QueryTypes.SELECT,
    },
  );
  const hayMas = filas.length > limite;
  const pagina = filas.slice(0, limite);
  const ultima = pagina.at(-1);
  const siguiente: Cursor = {
    version: 1,
    usuarioId,
    snapshot: cursor.snapshot,
    ultimo: ultima
      ? { actualizadoEn: ultima.actualizado_en, tipoEntidad: ultima.tipo_entidad, id: ultima.id }
      : cursor.ultimo,
    confirmado: !hayMas,
  };
  return {
    version_contrato: 1,
    cambios: {
      clientes: pagina
        .filter((fila) => fila.tipo_entidad === 'clientes')
        .map((fila) => fila.registro),
      productos: pagina
        .filter((fila) => fila.tipo_entidad === 'productos')
        .map((fila) => fila.registro),
      ventas: pagina.filter((fila) => fila.tipo_entidad === 'ventas').map((fila) => fila.registro),
      items: pagina.filter((fila) => fila.tipo_entidad === 'items').map((fila) => fila.registro),
      cuotas: pagina.filter((fila) => fila.tipo_entidad === 'cuotas').map((fila) => fila.registro),
      abonos: pagina.filter((fila) => fila.tipo_entidad === 'abonos').map((fila) => fila.registro),
      abonos_cuotas: pagina
        .filter((fila) => fila.tipo_entidad === 'abonos_cuotas')
        .map((fila) => fila.registro),
      egresos: pagina
        .filter((fila) => fila.tipo_entidad === 'egresos')
        .map((fila) => fila.registro),
      recordatorios: pagina
        .filter((fila) => fila.tipo_entidad === 'recordatorios')
        .map((fila) => fila.registro),
      configuracion_recordatorios: pagina
        .filter((fila) => fila.tipo_entidad === 'config_recordatorios')
        .map((fila) => fila.registro),
    },
    siguiente_cursor: firmarCursor(siguiente),
    hay_mas: hayMas,
  };
};
