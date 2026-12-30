import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, describe, expect, test } from '@jest/globals';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  Cliente,
  Cuota,
  Dispositivo,
  OperacionSync,
  Producto,
  Sesion,
  Usuario,
  Venta,
  VentaItem,
} from '../../src/models/index.js';
import { crearTokenAcceso } from '../../src/services/tokens.service.js';

const usuariosCreados: string[] = [];
const auth = (token: string): string => `Bearer ${token}`;

type Identidad = { usuarioId: string; dispositivoId: string; token: string };
type Resultado = {
  resultado: string;
  resultado_original: string | null;
  codigo: string | null;
  registros: null | {
    venta: Record<string, unknown>;
    items: Array<Record<string, unknown>>;
    cuotas: Array<Record<string, unknown>>;
    abonos: Array<Record<string, unknown>>;
    abonos_cuotas: Array<Record<string, unknown>>;
  };
  diferencias: Array<{ entidad: string; campos: Array<{ campo: string; valor_local: unknown; valor_servidor: unknown }> }>;
};

async function crearIdentidad(): Promise<Identidad> {
  const usuarioId = randomUUID();
  const dispositivoId = randomUUID();
  const sesionId = randomUUID();
  const ahora = new Date();
  await Usuario.create({
    id: usuarioId,
    nombre: 'Persona sintética',
    negocio: 'Negocio sintético',
    correo: `p04-${usuarioId}@example.com`,
    hashContrasena: 'hash-sintetico-no-real',
    rol: 'MERCHANT',
    politicaAceptadaEn: ahora,
    terminosAceptadosEn: ahora,
    mayoriaEdadDeclaradaEn: ahora,
  });
  usuariosCreados.push(usuarioId);
  await Dispositivo.create({ id: dispositivoId, usuarioId });
  await Sesion.create({
    id: sesionId,
    usuarioId,
    dispositivoId,
    hashTokenRenovacion: randomUUID(),
    expiraEn: new Date(ahora.getTime() + 60 * 60 * 1000),
  });
  const acceso = await crearTokenAcceso({ usuarioId, rol: 'MERCHANT', sesionId, dispositivoId, ahora });
  return { usuarioId, dispositivoId, token: acceso.tokenAcceso };
}

async function crearCliente(usuarioId: string) {
  return Cliente.create({
    id: randomUUID(),
    usuarioId,
    nombre: 'Cliente sintético',
    telefono: '+593991234567',
  });
}

const operacionVenta = (clienteId: string, cambios: Record<string, unknown> = {}) => ({
  id_operacion: randomUUID(),
  tipo: 'venta.crear',
  entidad_id: randomUUID(),
  creado_en: '2026-12-05T15:00:00Z',
  datos: {
    modalidad: 'credito',
    fecha: '2026-12-05',
    cliente_id: clienteId,
    items: [
      { id: randomUUID(), concepto: 'Artículo A', cantidad: 2, precio_unitario: 2000 },
      { id: randomUUID(), concepto: 'Artículo B', cantidad: 1, precio_unitario: 1000 },
    ],
    total: 5000,
    numero_cuotas: 2,
    frecuencia: 'mensual',
    fecha_primera_cuota: '2027-01-31',
    cuotas: [
      { id: randomUUID(), numero: 1, fecha_vencimiento: '2027-01-31', monto: 2500 },
      { id: randomUUID(), numero: 2, fecha_vencimiento: '2027-02-28', monto: 2500 },
    ],
    ...cambios,
  },
});

async function push(
  identidad: Identidad,
  operacion: ReturnType<typeof operacionVenta> | { id_operacion: string; tipo: string; entidad_id: string; creado_en: string; datos: Record<string, unknown> },
) {
  return request(crearApp())
    .post('/api/v1/sync/push')
    .set('Authorization', auth(identidad.token))
    .send({ version_contrato: 1, dispositivo_id: identidad.dispositivoId, operaciones: [operacion] });
}

const resultado = (respuesta: request.Response): Resultado =>
  (respuesta.body as { resultados: Resultado[] }).resultados[0] as Resultado;

describe('P-04 — RF-15, RF-17 y RF-18 por /sync', () => {
  const baseDatos = obtenerBaseDatos();
  const entornoAnterior = {
    node: process.env.NODE_ENV,
    access: process.env.JWT_ACCESS_SECRET,
    refresh: process.env.JWT_REFRESH_SECRET,
    cursor: process.env.SYNC_CURSOR_SECRET,
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = 'A'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'B'.repeat(32);
    process.env.SYNC_CURSOR_SECRET = 'C'.repeat(32);
    await baseDatos.authenticate();
  });

  afterEach(async () => {
    if (usuariosCreados.length > 0) await Usuario.destroy({ where: { id: usuariosCreados.splice(0) } });
  });

  afterAll(async () => {
    process.env.NODE_ENV = entornoAnterior.node;
    process.env.JWT_ACCESS_SECRET = entornoAnterior.access;
    process.env.JWT_REFRESH_SECRET = entornoAnterior.refresh;
    process.env.SYNC_CURSOR_SECRET = entornoAnterior.cursor;
    await baseDatos.close();
  });

  test('RF-15 CA1/CA4, RF-17 CA7: crea venta, ítems y cuotas con total recalculado', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id, { total: 1 });
    const respuesta = await push(identidad, operacion);

    expect(respuesta.status).toBe(200);
    expect(resultado(respuesta)).toMatchObject({
      resultado: 'aceptada',
      registros: {
        venta: { id: operacion.entidad_id, usuario_id: identidad.usuarioId, total: 5000, fecha: '2026-12-05' },
        items: [{ cantidad: 2, precio_unitario: 2000 }, { cantidad: 1, precio_unitario: 1000 }],
        cuotas: [{ numero: 1, monto: 2500 }, { numero: 2, monto: 2500 }],
        abonos: [],
        abonos_cuotas: [],
      },
    });
    expect(resultado(respuesta).diferencias).toContainEqual({
      entidad: 'venta',
      entidad_id: operacion.entidad_id,
      campos: [{ campo: 'total', valor_local: 1, valor_servidor: 5000 }],
    });
  });

  test('RF-17 CA4 y RF-18 CA5: resta pago inicial, recalcula cronograma y guarda el abono', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const pagoId = randomUUID();
    const operacion = operacionVenta(cliente.id, {
      total: 9999,
      numero_cuotas: 4,
      pago_inicial: { id: pagoId, monto: 1000, metodo_pago: 'efectivo' },
      cuotas: Array.from({ length: 4 }, (_, indice) => ({
        id: randomUUID(), numero: indice + 1, fecha_vencimiento: '2028-01-01', monto: 1,
      })),
    });
    const respuesta = await push(identidad, operacion);
    const obtenido = resultado(respuesta);

    expect(obtenido.resultado).toBe('aceptada');
    expect(obtenido.registros?.venta).toMatchObject({ total: 5000, estado: 'abonada' });
    expect(obtenido.registros?.cuotas.map(({ monto }) => monto)).toEqual([1000, 1000, 1000, 1000]);
    expect(obtenido.registros?.abonos).toEqual([
      expect.objectContaining({ id: pagoId, monto: 1000, tipo: 'pago_inicial', fecha: '2026-12-05' }),
    ]);
    expect(await Abono.count({ where: { id: pagoId, usuarioId: identidad.usuarioId } })).toBe(1);
    expect(obtenido.diferencias.filter(({ entidad }) => entidad === 'cuota')).toHaveLength(4);
  });

  test('RF-17 CA4: pago inicial cero se omite y no crea un abono', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const pagoId = randomUUID();
    const respuesta = await push(identidad, operacionVenta(cliente.id, {
      pago_inicial: { id: pagoId, monto: 0, metodo_pago: 'transferencia' },
    }));

    expect(resultado(respuesta)).toMatchObject({ resultado: 'aceptada', registros: { abonos: [] } });
    expect(await Abono.count({ where: { id: pagoId } })).toBe(0);
  });

  test.each([
    ['sin cliente', (datos: Record<string, unknown>) => { delete datos.cliente_id; }, 400, 'lote_invalido'],
    ['sin ítems', (datos: Record<string, unknown>) => { datos.items = []; }, 400, 'lote_invalido'],
    ['cantidad cero', (datos: Record<string, unknown>) => { datos.items = [{ id: randomUUID(), concepto: 'X', cantidad: 0, precio_unitario: 1 }]; }, 400, 'lote_invalido'],
    ['precio cero', (datos: Record<string, unknown>) => { datos.items = [{ id: randomUUID(), concepto: 'X', cantidad: 1, precio_unitario: 0 }]; }, 400, 'lote_invalido'],
    ['cero cuotas', (datos: Record<string, unknown>) => { datos.numero_cuotas = 0; }, 400, 'lote_invalido'],
    ['trece cuotas', (datos: Record<string, unknown>) => { datos.numero_cuotas = 13; }, 400, 'lote_invalido'],
  ])('RF-15 CA2/CA3 y RF-17 CA1/CA2: rechaza %s', async (_caso, alterar, estado, codigo) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id);
    alterar(operacion.datos);
    const respuesta = await push(identidad, operacion);
    expect(respuesta.status).toBe(estado);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe(codigo);
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-17 CA1: cliente ajeno recibe la misma respuesta recuperable sin revelar datos', async () => {
    const identidad = await crearIdentidad();
    const ajena = await crearIdentidad();
    const clienteAjeno = await crearCliente(ajena.usuarioId);
    const respuesta = await push(identidad, operacionVenta(clienteAjeno.id));
    expect(respuesta.status).toBe(200);
    expect(resultado(respuesta)).toMatchObject({ resultado: 'reintentar', codigo: 'dependencia_pendiente', registros: null });
  });

  test('RF-17 CA2/CA7: rechaza cuotas incoherentes y la operación no guarda parcialmente la venta', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id, {
      cuotas: [{ id: randomUUID(), numero: 1, fecha_vencimiento: '2027-01-31', monto: 5000 }],
    });
    const respuesta = await push(identidad, operacion);
    expect(resultado(respuesta)).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos' });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
    expect(await Cuota.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
    expect(await Abono.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
  });

  test.each([5000, 5001])('RF-17 CA5: rechaza pago inicial de %i igual o mayor al total', async (monto) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id, {
      pago_inicial: { id: randomUUID(), monto, metodo_pago: 'efectivo' },
    });
    const respuesta = await push(identidad, operacion);
    expect(resultado(respuesta)).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos' });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-17 CA7 y RF-48 CA2: reenvío devuelve duplicada sin duplicar registros', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id);
    const primera = await push(identidad, operacion);
    const repetida = await push(identidad, operacion);
    expect(resultado(primera).resultado).toBe('aceptada');
    expect(resultado(repetida)).toMatchObject({ resultado: 'duplicada', resultado_original: 'aceptada' });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(1);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(2);
    expect(await Cuota.count({ where: { ventaId: operacion.entidad_id } })).toBe(2);
    expect(await OperacionSync.count({ where: { idOperacion: operacion.id_operacion } })).toBe(1);
  });

  test.each([
    ['ítem', 'item'],
    ['cuota', 'cuota'],
    ['pago inicial', 'pago_inicial'],
  ] as const)(
    'RF-17 CA7, RF-48 CA2 y RF-05: colisión UUID de %s propia queda rechazada, persistida e idempotente',
    async (_descripcion, tipo) => {
      const identidad = await crearIdentidad();
      const cliente = await crearCliente(identidad.usuarioId);
      const pagoId = randomUUID();
      const inicial = operacionVenta(cliente.id, {
        pago_inicial: { id: pagoId, monto: 500, metodo_pago: 'efectivo' },
      });
      expect(resultado(await push(identidad, inicial)).resultado).toBe('aceptada');

      const colisionId =
        tipo === 'item'
          ? (inicial.datos.items as Array<{ id: string }>)[0]?.id
          : tipo === 'cuota'
            ? (inicial.datos.cuotas as Array<{ id: string }>)[0]?.id
            : pagoId;
      expect(colisionId).toBeDefined();
      const operacion = operacionVenta(cliente.id, {
        ...(tipo === 'item'
          ? { items: [{ id: colisionId, concepto: 'Artículo repetido', cantidad: 1, precio_unitario: 5000 }] }
          : {}),
        ...(tipo === 'cuota'
          ? {
              cuotas: [
                { id: colisionId, numero: 1, fecha_vencimiento: '2027-01-31', monto: 2500 },
                { id: randomUUID(), numero: 2, fecha_vencimiento: '2027-02-28', monto: 2500 },
              ],
            }
          : {}),
        ...(tipo === 'pago_inicial'
          ? { pago_inicial: { id: colisionId, monto: 500, metodo_pago: 'efectivo' } }
          : {}),
      });

      const primera = await push(identidad, operacion);
      const repetida = await push(identidad, operacion);
      expect(primera.status).toBe(200);
      expect(resultado(primera)).toMatchObject({
        resultado: 'rechazada', codigo: 'datos_invalidos', registros: null,
        motivo: 'Uno o más identificadores de la venta ya están en uso',
      });
      expect(resultado(repetida)).toMatchObject({
        resultado: 'duplicada', resultado_original: 'rechazada', codigo: 'datos_invalidos', registros: null,
      });
      expect(await OperacionSync.count({ where: { idOperacion: operacion.id_operacion, usuarioId: identidad.usuarioId } })).toBe(1);
      expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    },
  );

  test.each([
    ['ítem', 'item'],
    ['cuota', 'cuota'],
    ['pago inicial', 'pago_inicial'],
  ] as const)(
    'RF-17 CA7, RF-48 CA2 y RF-05: colisión UUID de %s ajena no revela al propietario y es idempotente',
    async (_descripcion, tipo) => {
      const identidad = await crearIdentidad();
      const ajena = await crearIdentidad();
      const cliente = await crearCliente(identidad.usuarioId);
      const clienteAjeno = await crearCliente(ajena.usuarioId);
      const pagoAjenoId = randomUUID();
      const inicialAjena = operacionVenta(clienteAjeno.id, {
        pago_inicial: { id: pagoAjenoId, monto: 500, metodo_pago: 'efectivo' },
      });
      expect(resultado(await push(ajena, inicialAjena)).resultado).toBe('aceptada');

      const colisionId =
        tipo === 'item'
          ? (inicialAjena.datos.items as Array<{ id: string }>)[0]?.id
          : tipo === 'cuota'
            ? (inicialAjena.datos.cuotas as Array<{ id: string }>)[0]?.id
            : pagoAjenoId;
      const operacion = operacionVenta(cliente.id, {
        ...(tipo === 'item'
          ? { items: [{ id: colisionId, concepto: 'Artículo sintético', cantidad: 1, precio_unitario: 5000 }] }
          : {}),
        ...(tipo === 'cuota'
          ? {
              cuotas: [
                { id: colisionId, numero: 1, fecha_vencimiento: '2027-01-31', monto: 2500 },
                { id: randomUUID(), numero: 2, fecha_vencimiento: '2027-02-28', monto: 2500 },
              ],
            }
          : {}),
        ...(tipo === 'pago_inicial'
          ? { pago_inicial: { id: colisionId, monto: 500, metodo_pago: 'efectivo' } }
          : {}),
      });
      const primera = await push(identidad, operacion);
      const repetida = await push(identidad, operacion);

      expect(primera.status).toBe(200);
      expect(resultado(primera)).toMatchObject({
        resultado: 'rechazada', codigo: 'datos_invalidos', registros: null,
        motivo: 'Uno o más identificadores de la venta ya están en uso',
      });
      expect(JSON.stringify(resultado(primera))).not.toContain(ajena.usuarioId);
      expect(resultado(repetida)).toMatchObject({
        resultado: 'duplicada', resultado_original: 'rechazada', codigo: 'datos_invalidos', registros: null,
      });
      expect(await OperacionSync.count({ where: { idOperacion: operacion.id_operacion, usuarioId: identidad.usuarioId } })).toBe(1);
      expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    },
  );

  test.each([
    ['fecha de venta', (datos: Record<string, unknown>) => { datos.fecha = '2026-02-30'; }],
    ['fecha de primera cuota', (datos: Record<string, unknown>) => { datos.fecha_primera_cuota = '2027-02-29'; }],
    ['fecha local de cuota', (datos: Record<string, unknown>) => {
      datos.cuotas = [{ id: randomUUID(), numero: 1, fecha_vencimiento: '2027-04-31', monto: 2500 },
        { id: randomUUID(), numero: 2, fecha_vencimiento: '2027-05-31', monto: 2500 }];
    }],
  ])('RF-15 CA4 y RF-17 CA3/CA7: rechaza %s imposible en calendario', async (_caso, alterar) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id);
    alterar(operacion.datos);
    const respuesta = await push(identidad, operacion);
    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test.each([
    ['cantidad', (datos: Record<string, unknown>) => { datos.items = [{ id: randomUUID(), concepto: 'X', cantidad: Number.MAX_SAFE_INTEGER + 1, precio_unitario: 1 }]; }],
    ['precio unitario', (datos: Record<string, unknown>) => { datos.items = [{ id: randomUUID(), concepto: 'X', cantidad: 1, precio_unitario: Number.MAX_SAFE_INTEGER + 1 }]; }],
    ['total declarado', (datos: Record<string, unknown>) => { datos.total = Number.MAX_SAFE_INTEGER + 1; }],
  ])('RF-15 CA1/CA3 y RF-17 CA7: rechaza %s fuera del entero seguro', async (_caso, alterar) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id);
    alterar(operacion.datos);
    const respuesta = await push(identidad, operacion);
    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test.each([
    // A6 M-2: `cantidad` se acota al INTEGER de PostgreSQL; el desborde de dinero se
    // prueba con cantidad pequeña y `precio_unitario` grande.
    ['multiplicación', [{ cantidad: 2, precio_unitario: Number.MAX_SAFE_INTEGER }]],
    ['suma', [{ cantidad: 1, precio_unitario: Number.MAX_SAFE_INTEGER }, { cantidad: 1, precio_unitario: 1 }]],
  ])('RF-15 CA1 y RF-17 CA7: rechaza desborde seguro de %s sin persistencia parcial', async (_caso, valores) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const items = valores.map((valor) => ({ id: randomUUID(), concepto: 'X', ...valor }));
    const operacion = operacionVenta(cliente.id, { items });
    const respuesta = await push(identidad, operacion);
    expect(respuesta.status).toBe(200);
    expect(resultado(respuesta)).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos', registros: null });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
  });

  test('RF-15 CA3: una cantidad mayor al INTEGER de PostgreSQL se rechaza en formato', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionVenta(cliente.id, {
      items: [{ id: randomUUID(), concepto: 'X', cantidad: 2147483648, precio_unitario: 1 }],
    });
    const respuesta = await push(identidad, operacion);
    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
  });

  test('RF-17 CA7 y RF-10 CA1: cambios pagina ventas, ítems, cuotas y abonos en el cursor global y aísla usuario', async () => {
    const identidad = await crearIdentidad();
    const ajena = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const clienteAjeno = await crearCliente(ajena.usuarioId);
    const pagoPropioId = randomUUID();
    const propia = operacionVenta(cliente.id, { pago_inicial: { id: pagoPropioId, monto: 1000, metodo_pago: 'efectivo' } });
    const extraña = operacionVenta(clienteAjeno.id, { pago_inicial: { id: randomUUID(), monto: 500, metodo_pago: 'efectivo' } });
    expect(resultado(await push(identidad, propia)).resultado).toBe('aceptada');
    expect(resultado(await push(ajena, extraña)).resultado).toBe('aceptada');

    const vistos: { ventas: Array<{ id: string }>; items: Array<{ id: string }>; cuotas: Array<{ id: string }>; abonos: Array<{ id: string }> } = {
      ventas: [], items: [], cuotas: [], abonos: [],
    };
    const tipos = ['ventas', 'items', 'cuotas', 'abonos'] as const;
    let desde: string | undefined;
    let hayMas = true;
    while (hayMas) {
      const ruta = `/api/v1/sync/cambios?version_contrato=1&limite=1${desde ? `&desde=${encodeURIComponent(desde)}` : ''}`;
      const respuesta = await request(crearApp()).get(ruta).set('Authorization', auth(identidad.token));
      expect(respuesta.status).toBe(200);
      const cuerpo = respuesta.body as { cambios: Record<string, Array<{ id: string }>>; siguiente_cursor: string; hay_mas: boolean };
      for (const tipo of tipos) vistos[tipo].push(...(cuerpo.cambios[tipo] ?? []));
      desde = cuerpo.siguiente_cursor;
      hayMas = cuerpo.hay_mas;
    }

    expect(vistos.ventas.map(({ id }) => id)).toEqual([propia.entidad_id]);
    expect(vistos.items.map(({ id }) => id).sort()).toEqual((propia.datos.items as Array<{ id: string }>).map(({ id }) => id).sort());
    expect(vistos.cuotas.map(({ id }) => id).sort()).toEqual((propia.datos.cuotas as Array<{ id: string }>).map(({ id }) => id).sort());
    expect(vistos.abonos.map(({ id }) => id)).toEqual([pagoPropioId]);
    expect(Object.values(vistos).flat().map(({ id }) => id)).not.toContain(extraña.entidad_id);
  });

  test('P0.4 / RF-21: venta sobre stock disponible registra stock_descontado real y su anulación no infla el inventario', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const producto = await Producto.create({
      id: randomUUID(),
      usuarioId: identidad.usuarioId,
      nombre: 'Producto Stock P04',
      precio: 2000,
      stock: 2,
      stockMinimo: 1,
    });

    const itemId = randomUUID();
    const ventaOp = operacionVenta(cliente.id, {
      items: [
        {
          id: itemId,
          producto_id: producto.id,
          concepto: 'Producto Stock P04',
          cantidad: 5,
          precio_unitario: 2000,
        },
      ],
      cuotas: [
        { id: randomUUID(), numero: 1, fecha_vencimiento: '2026-06-01', monto: 5000 },
        { id: randomUUID(), numero: 2, fecha_vencimiento: '2026-07-01', monto: 5000 },
      ],
    });
    expect(resultado(await push(identidad, ventaOp)).resultado).toBe('aceptada');

    await producto.reload();
    expect(Number(producto.stock)).toBe(0);
    const itemDb = await VentaItem.findByPk(itemId);
    expect(itemDb?.stockDescontado).toBe(2);

    // Simula reposición de +10 antes de anular la venta
    await producto.update({ stock: 10 });

    const anularOp = {
      id_operacion: randomUUID(),
      tipo: 'venta.anular',
      entidad_id: ventaOp.entidad_id,
      creado_en: new Date().toISOString(),
      datos: { motivo: 'Corrección de prueba P0.4' },
    };
    expect(resultado(await push(identidad, anularOp)).resultado).toBe('aceptada');

    await producto.reload();
    // Debe devolver solo 2 (lo descontado realmente), no 5 -> 10 + 2 = 12
    expect(Number(producto.stock)).toBe(12);

    // Segunda anulación (otro id_operacion) no vuelve a sumar stock
    const reanularOp = {
      id_operacion: randomUUID(),
      tipo: 'venta.anular',
      entidad_id: ventaOp.entidad_id,
      creado_en: new Date().toISOString(),
      datos: { motivo: 'Reintento' },
    };
    const resReanular = resultado(await push(identidad, reanularOp));
    expect(resReanular.resultado).toBe('aceptada');
    expect(resReanular.codigo).toBe('ya_anulada');
    await producto.reload();
    expect(Number(producto.stock)).toBe(12);
  });
});
