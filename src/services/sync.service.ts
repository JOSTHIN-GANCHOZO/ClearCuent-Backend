import { createHmac, timingSafeEqual } from 'node:crypto';

import { QueryTypes, UniqueConstraintError, type Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { obtenerSecretoCursorSync } from '../config/entorno.js';
import { Abono, Cliente, Cuota, OperacionSync, Venta, VentaItem } from '../models/index.js';
import type { PushSyncEntrada } from '../schemas/sync.schema.js';
import { calcularCronogramaCuotas } from '../utils/cronogramaCuotas.js';
import { serializarCliente } from './clientes.service.js';

type ResultadoOperacion = {
  id_operacion: string;
  resultado: 'aceptada' | 'duplicada' | 'rechazada';
  resultado_original: 'aceptada' | 'rechazada' | null;
  codigo: string | null;
  motivo: string | null;
  comprobante_definitivo: null;
  revisar: boolean;
  registros: Record<string, unknown> | null;
  diferencias: Array<{ entidad: string; entidad_id: string; campos: Array<{ campo: string; valor_local: unknown; valor_servidor: unknown }> }>;
};

const resultadoRechazado = (idOperacion: string, codigo: string, motivo: string): ResultadoOperacion => ({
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

const procesarVentaCredito = async (
  usuarioId: string,
  operacion: Extract<PushSyncEntrada['operaciones'][number], { tipo: 'venta.crear' }>,
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const datos = operacion.datos;
  const cliente = await Cliente.findOne({ where: { id: datos.cliente_id, usuarioId }, transaction });
  if (!cliente) return resultadoRechazado(operacion.id_operacion, 'registro_inexistente', 'El cliente no está disponible');
  if (datos.items.some((item) => item.producto_id !== undefined)) {
    return resultadoRechazado(operacion.id_operacion, 'datos_invalidos', 'Esta etapa admite únicamente ítems manuales');
  }
  const idsItems = new Set(datos.items.map(({ id }) => id));
  const idsCuotas = new Set(datos.cuotas.map(({ id }) => id));
  const numerosCuotas = new Set(datos.cuotas.map(({ numero }) => numero));
  if (
    idsItems.size !== datos.items.length ||
    idsCuotas.size !== datos.cuotas.length ||
    datos.cuotas.length !== datos.numero_cuotas ||
    numerosCuotas.size !== datos.numero_cuotas ||
    !Array.from({ length: datos.numero_cuotas }, (_, indice) => indice + 1).every((numero) => numerosCuotas.has(numero))
  ) {
    return resultadoRechazado(operacion.id_operacion, 'datos_invalidos', 'Los ítems o cuotas no son coherentes');
  }
  const total = datos.items.reduce((acumulado, item) => {
    const subtotal = item.cantidad * item.precio_unitario;
    if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(acumulado + subtotal)) return Number.NaN;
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
    return resultadoRechazado(operacion.id_operacion, 'datos_invalidos', 'El plan de cuotas no es válido');
  }
  const existente = await Venta.findByPk(operacion.entidad_id, { transaction });
  if (existente) {
    return resultadoRechazado(operacion.id_operacion, 'datos_invalidos', 'El identificador de la venta ya está en uso');
  }

  const [itemsExistentes, cuotasExistentes, pagoInicialExistente] = await Promise.all([
    Promise.all(datos.items.map(({ id }) => VentaItem.findByPk(id, { transaction }))),
    Promise.all(datos.cuotas.map(({ id }) => Cuota.findByPk(id, { transaction }))),
    datos.pago_inicial ? Abono.findByPk(datos.pago_inicial.id, { transaction }) : null,
  ]);
  if (
    itemsExistentes.some((item) => item !== null) ||
    cuotasExistentes.some((cuota) => cuota !== null) ||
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
  await Venta.create({
    id: operacion.entidad_id, usuarioId, clienteId: datos.cliente_id, modalidad: 'credito', total,
    fecha: datos.fecha, numeroCuotas: datos.numero_cuotas, frecuencia: datos.frecuencia,
    estado: pagoInicial > 0 ? 'abonada' : 'pendiente', revisar: false,
    codigoProvisional: datos.codigo_provisional ?? null, creadoEn: ahora, actualizadoEn: ahora,
  }, { transaction });
  await VentaItem.bulkCreate(datos.items.map((item) => ({
    id: item.id, usuarioId, ventaId: operacion.entidad_id, productoId: null,
    concepto: item.concepto, cantidad: item.cantidad, precioUnitario: item.precio_unitario,
    creadoEn: ahora, actualizadoEn: ahora,
  })), { transaction });
  const cuotaPorNumero = new Map(datos.cuotas.map((cuota) => [cuota.numero, cuota]));
  await Cuota.bulkCreate(cronograma.map((cuota) => ({
    id: cuotaPorNumero.get(cuota.numero)?.id, usuarioId, ventaId: operacion.entidad_id,
    numero: cuota.numero, fechaVencimiento: cuota.fecha, monto: cuota.monto,
    montoPagado: 0, estado: 'pendiente', creadoEn: ahora, actualizadoEn: ahora,
  })), { transaction });
  if (datos.pago_inicial && pagoInicial > 0) {
    await Abono.create({
      id: datos.pago_inicial.id, usuarioId, ventaId: operacion.entidad_id, monto: pagoInicial,
      fecha: datos.fecha, metodoPago: datos.pago_inicial.metodo_pago,
      referencia: datos.pago_inicial.referencia ?? null, tipo: 'pago_inicial', revisar: false,
      estado: 'vigente', creadoEn: ahora, actualizadoEn: ahora,
    }, { transaction });
  }

  const diferencias: ResultadoOperacion['diferencias'] = [];
  if (datos.total !== total) diferencias.push({ entidad: 'venta', entidad_id: operacion.entidad_id, campos: [{ campo: 'total', valor_local: datos.total, valor_servidor: total }] });
  for (const cuota of cronograma) {
    const local = cuotaPorNumero.get(cuota.numero);
    if (local && (local.monto !== cuota.monto || local.fecha_vencimiento !== cuota.fecha)) {
      const campos = [];
      if (local.monto !== cuota.monto) campos.push({ campo: 'monto', valor_local: local.monto, valor_servidor: cuota.monto });
      if (local.fecha_vencimiento !== cuota.fecha) campos.push({ campo: 'fecha_vencimiento', valor_local: local.fecha_vencimiento, valor_servidor: cuota.fecha });
      diferencias.push({ entidad: 'cuota', entidad_id: local.id, campos });
    }
  }
  const timestamp = ahora.toISOString();
  return {
    id_operacion: operacion.id_operacion, resultado: 'aceptada', resultado_original: null,
    codigo: null, motivo: null, comprobante_definitivo: null, revisar: false, diferencias,
    registros: {
      venta: { id: operacion.entidad_id, usuario_id: usuarioId, cliente_id: datos.cliente_id, modalidad: 'credito', total, fecha: datos.fecha, numero_cuotas: datos.numero_cuotas, frecuencia: datos.frecuencia, estado: pagoInicial > 0 ? 'abonada' : 'pendiente', motivo_anulacion: null, revisar: false, codigo_comprobante: null, codigo_provisional: datos.codigo_provisional ?? null, creado_en: timestamp, actualizado_en: timestamp },
      items: datos.items.map((item) => ({ id: item.id, usuario_id: usuarioId, venta_id: operacion.entidad_id, producto_id: null, concepto: item.concepto, cantidad: item.cantidad, precio_unitario: item.precio_unitario, creado_en: timestamp, actualizado_en: timestamp })),
      cuotas: cronograma.map((cuota) => ({ id: cuotaPorNumero.get(cuota.numero)?.id, usuario_id: usuarioId, venta_id: operacion.entidad_id, numero: cuota.numero, fecha_vencimiento: cuota.fecha, monto: cuota.monto, monto_pagado: 0, estado: 'pendiente', creado_en: timestamp, actualizado_en: timestamp })),
      abonos: datos.pago_inicial && pagoInicial > 0 ? [{ id: datos.pago_inicial.id, usuario_id: usuarioId, venta_id: operacion.entidad_id, monto: pagoInicial, fecha: datos.fecha, metodo_pago: datos.pago_inicial.metodo_pago, referencia: datos.pago_inicial.referencia ?? null, tipo: 'pago_inicial', revisar: false, codigo_comprobante: null, codigo_provisional: null, estado: 'vigente', motivo_anulacion: null, creado_en: timestamp, actualizado_en: timestamp }] : [],
      abonos_cuotas: [],
    },
  };
};

const procesarOperacion = async (
  usuarioId: string,
  dispositivoId: string,
  operacion: PushSyncEntrada['operaciones'][number],
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const existente = await OperacionSync.findByPk(operacion.id_operacion, { transaction });
  if (existente) {
    if (existente.usuarioId !== usuarioId) {
      return resultadoRechazado(operacion.id_operacion, 'registro_inexistente', 'La operación no está disponible');
    }
    const original = existente.respuesta as ResultadoOperacion;
    return { ...original, resultado: 'duplicada', resultado_original: original.resultado as 'aceptada' | 'rechazada' };
  }

  if (operacion.tipo === 'venta.crear') {
    const respuesta = await procesarVentaCredito(usuarioId, operacion, transaction);
    await OperacionSync.create({ idOperacion: operacion.id_operacion, usuarioId, dispositivoId, tipo: operacion.tipo, entidadId: operacion.entidad_id, fechaRecibida: new Date(), resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada', respuesta }, { transaction });
    return respuesta;
  }

  const yaExiste = await Cliente.findOne({ where: { id: operacion.entidad_id }, transaction });
  let respuesta: ResultadoOperacion;
  if (yaExiste) {
    // Esquema v1: una referencia ajena se trata como inexistente; no se revela su existencia.
    respuesta =
      yaExiste.usuarioId === usuarioId
        ? resultadoRechazado(operacion.id_operacion, 'datos_invalidos', 'El identificador del cliente ya está en uso')
        : resultadoRechazado(operacion.id_operacion, 'registro_inexistente', 'El cliente no está disponible');
  } else {
    const cliente = await Cliente.create(
      {
        id: operacion.entidad_id,
        usuarioId,
        nombre: operacion.datos.nombre,
        telefono: operacion.datos.telefono,
        direccion: operacion.datos.direccion ?? null,
        notas: operacion.datos.notas ?? null,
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
    },
    { transaction },
  );
  return respuesta;
};

export const pushClientes = async (usuarioId: string, dispositivoId: string, entrada: PushSyncEntrada) => {
  if (entrada.dispositivo_id !== dispositivoId) throw new Error('sesion_revocada');
  const resultados: ResultadoOperacion[] = [];
  const baseDatos = obtenerBaseDatos();
  for (const operacion of entrada.operaciones) {
    try {
      resultados.push(
        await baseDatos.transaction((transaction) =>
          procesarOperacion(usuarioId, dispositivoId, operacion, transaction),
        ),
      );
    } catch (error) {
      if (!(error instanceof UniqueConstraintError)) throw error;
      // RF-48 CA2-CA3: una carrera puede ganar entre la lectura y el INSERT. La
      // transacción perdedora se reabre para devolver la respuesta ya persistida.
      resultados.push(
        await baseDatos.transaction((transaction) =>
          procesarOperacion(usuarioId, dispositivoId, operacion, transaction),
        ),
      );
    }
  }
  return { resultados };
};

type TipoEntidadCambio = 'clientes' | 'ventas' | 'items' | 'cuotas' | 'abonos' | 'abonos_cuotas';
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
  const [datos, firma] = valor.split('.');
  if (!datos || !firma) throw new Error('cursor_invalido');
  const esperada = createHmac('sha256', obtenerSecretoCursorSync()).update(datos).digest();
  const recibida = Buffer.from(firma, 'base64url');
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) throw new Error('cursor_invalido');
  const cursor = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8')) as Cursor;
  if (
    cursor.version !== 1 ||
    cursor.usuarioId !== usuarioId ||
    !cursor.snapshot ||
    typeof cursor.confirmado !== 'boolean' ||
    (cursor.ultimo !== null &&
      (!['clientes', 'ventas', 'items', 'cuotas', 'abonos', 'abonos_cuotas'].includes(cursor.ultimo.tipoEntidad) ||
        !cursor.ultimo.id ||
        !cursor.ultimo.actualizadoEn))
  ) {
    throw new Error('cursor_invalido');
  }
  return cursor;
};

type CambioFila = { id: string; tipo_entidad: TipoEntidadCambio; actualizado_en: string; registro: Record<string, unknown> };

const FORMATO_TIMESTAMP = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

const obtenerSnapshot = async (): Promise<string> => {
  const [fila] = await obtenerBaseDatos().query<{ snapshot: string }>(
    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}) AS snapshot`,
    { type: QueryTypes.SELECT },
  );
  if (!fila) throw new Error('snapshot_no_disponible');
  return fila.snapshot;
};

export const obtenerCambiosClientes = async (usuarioId: string, desde: string | undefined, limite: number) => {
  const base: Cursor = desde
    ? leerCursor(desde, usuarioId)
    : { version: 1, usuarioId, snapshot: await obtenerSnapshot(), ultimo: null, confirmado: false };
  // Contrato §3: un cursor confirmado inicia un ciclo con nuevo snapshot; las páginas
  // intermedias conservan el snapshot fijado en la primera página.
  const cursor: Cursor = base.confirmado
    ? { ...base, snapshot: await obtenerSnapshot(), confirmado: false }
    : base;
  // PostgreSQL conserva microsegundos y JavaScript Date no. El cursor y la comparación
  // usan texto UTC de seis decimales para no repetir ni saltar la fila límite.
  const filas = await obtenerBaseDatos().query<CambioFila>(
    `WITH cambios AS (
       SELECT id, actualizado_en, 'clientes'::text AS tipo_entidad, 1 AS orden,
         jsonb_build_object('id',id,'usuario_id',usuario_id,'nombre',nombre,'telefono',telefono,
           'direccion',direccion,'notas',notas,'recordatorios_activos',recordatorios_activos,
           'creado_en',to_char(creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
           'actualizado_en',to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP})) AS registro
       FROM clientes WHERE usuario_id=:usuarioId
       UNION ALL
       SELECT id, actualizado_en, 'ventas', 2,
         jsonb_build_object('id',id,'usuario_id',usuario_id,'cliente_id',cliente_id,'modalidad',modalidad,
           'total',total,'fecha',fecha,'numero_cuotas',numero_cuotas,'frecuencia',frecuencia,'estado',estado,
           'motivo_anulacion',motivo_anulacion,'revisar',revisar,'codigo_comprobante',codigo_comprobante,
           'codigo_provisional',codigo_provisional,'creado_en',to_char(creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
           'actualizado_en',to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
       FROM ventas WHERE usuario_id=:usuarioId
       UNION ALL
       SELECT id, actualizado_en, 'items', 3,
         jsonb_build_object('id',id,'usuario_id',usuario_id,'venta_id',venta_id,'producto_id',producto_id,
           'concepto',concepto,'cantidad',cantidad,'precio_unitario',precio_unitario,
           'creado_en',to_char(creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
           'actualizado_en',to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
       FROM venta_items WHERE usuario_id=:usuarioId
       UNION ALL
       SELECT id, actualizado_en, 'cuotas', 4,
         jsonb_build_object('id',id,'usuario_id',usuario_id,'venta_id',venta_id,'numero',numero,
           'fecha_vencimiento',fecha_vencimiento,'monto',monto,'monto_pagado',monto_pagado,'estado',estado,
           'creado_en',to_char(creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
           'actualizado_en',to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
       FROM cuotas WHERE usuario_id=:usuarioId
       UNION ALL
       SELECT id, actualizado_en, 'abonos', 5,
         jsonb_build_object('id',id,'usuario_id',usuario_id,'venta_id',venta_id,'monto',monto,'fecha',fecha,
           'metodo_pago',metodo_pago,'referencia',referencia,'tipo',tipo,'revisar',revisar,
           'codigo_comprobante',codigo_comprobante,'codigo_provisional',codigo_provisional,'estado',estado,
           'motivo_anulacion',motivo_anulacion,'creado_en',to_char(creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
           'actualizado_en',to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
       FROM abonos WHERE usuario_id=:usuarioId
       UNION ALL
       SELECT id, actualizado_en, 'abonos_cuotas', 6,
         jsonb_build_object('id',id,'usuario_id',usuario_id,'venta_id',venta_id,'abono_id',abono_id,
           'cuota_id',cuota_id,'monto_aplicado',monto_aplicado,
           'creado_en',to_char(creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}),
           'actualizado_en',to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}))
       FROM abonos_cuotas WHERE usuario_id=:usuarioId
     )
     SELECT id, tipo_entidad, to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}) AS actualizado_en, registro
     FROM cambios
     WHERE actualizado_en <= CAST(:snapshot AS timestamptz)
       ${cursor.ultimo ? `AND (actualizado_en, orden, id) > (
         CAST(:ultimoActualizado AS timestamptz),
         CASE :ultimoTipo WHEN 'clientes' THEN 1 WHEN 'ventas' THEN 2 WHEN 'items' THEN 3
           WHEN 'cuotas' THEN 4 WHEN 'abonos' THEN 5 ELSE 6 END,
         CAST(:ultimoId AS uuid))` : ''}
     ORDER BY actualizado_en ASC, orden ASC, id ASC
     LIMIT :limite`,
    {
      replacements: {
        usuarioId,
        snapshot: cursor.snapshot,
        ...(cursor.ultimo
          ? { ultimoActualizado: cursor.ultimo.actualizadoEn, ultimoTipo: cursor.ultimo.tipoEntidad, ultimoId: cursor.ultimo.id }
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
      clientes: pagina.filter((fila) => fila.tipo_entidad === 'clientes').map((fila) => fila.registro),
      productos: [],
      ventas: pagina.filter((fila) => fila.tipo_entidad === 'ventas').map((fila) => fila.registro),
      items: pagina.filter((fila) => fila.tipo_entidad === 'items').map((fila) => fila.registro),
      cuotas: pagina.filter((fila) => fila.tipo_entidad === 'cuotas').map((fila) => fila.registro),
      abonos: pagina.filter((fila) => fila.tipo_entidad === 'abonos').map((fila) => fila.registro),
      abonos_cuotas: pagina.filter((fila) => fila.tipo_entidad === 'abonos_cuotas').map((fila) => fila.registro),
      egresos: [], recordatorios: [], configuracion_recordatorios: [],
    },
    siguiente_cursor: firmarCursor(siguiente),
    hay_mas: hayMas,
  };
};
