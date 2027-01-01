import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, describe, expect, test } from '@jest/globals';
import { QueryTypes } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { actualizarVencimientos } from '../../src/jobs/actualizarVencimientos.job.js';
import { calcularPayloadHash } from '../../src/services/sync.service.js';
import {
  Abono,
  AbonoCuota,
  Cliente,
  Cuota,
  Dispositivo,
  OperacionSync,
  Sesion,
  Usuario,
  Venta,
} from '../../src/models/index.js';
import { crearTokenAcceso } from '../../src/services/tokens.service.js';

type Identidad = { usuarioId: string; dispositivoId: string; token: string };
type Resultado = {
  resultado: string;
  resultado_original: string | null;
  codigo: string | null;
  motivo: string | null;
  revisar: boolean;
  registros: null | {
    abono: Record<string, unknown>;
    venta: Record<string, unknown>;
    cuotas: Array<Record<string, unknown>>;
    abonos_cuotas: Array<Record<string, unknown>>;
  };
};

const baseDatos = obtenerBaseDatos();
const usuariosCreados: string[] = [];
const auth = (token: string): string => `Bearer ${token}`;

async function crearIdentidad(): Promise<Identidad> {
  const usuarioId = randomUUID();
  const dispositivoId = randomUUID();
  const sesionId = randomUUID();
  const ahora = new Date();
  await Usuario.create({
    id: usuarioId,
    nombre: 'Persona sintética',
    negocio: 'Negocio sintético',
    correo: `p05-${usuarioId}@example.com`,
    hashContrasena: 'hash-sintetico-no-real',
    rol: 'MERCHANT',
    zonaHoraria: 'America/Guayaquil',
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

async function crearCliente(usuarioId: string): Promise<Cliente> {
  return Cliente.create({
    id: randomUUID(),
    usuarioId,
    nombre: 'Cliente sintético',
    telefono: '+593991234567',
  });
}

const operacionVenta = (
  clienteId: string,
  cambios: Record<string, unknown> = {},
) => ({
  id_operacion: randomUUID(),
  tipo: 'venta.crear' as const,
  entidad_id: randomUUID(),
  creado_en: '2026-12-05T15:00:00Z',
  datos: {
    modalidad: 'credito' as const,
    fecha: '2026-12-05',
    cliente_id: clienteId,
    items: [{ id: randomUUID(), concepto: 'Artículo sintético', cantidad: 1, precio_unitario: 5000 }],
    total: 5000,
    numero_cuotas: 2,
    frecuencia: 'mensual' as const,
    fecha_primera_cuota: '2027-01-31',
    cuotas: [
      { id: randomUUID(), numero: 1, fecha_vencimiento: '2027-01-31', monto: 2500 },
      { id: randomUUID(), numero: 2, fecha_vencimiento: '2027-02-28', monto: 2500 },
    ],
    ...cambios,
  },
});

const operacionAbono = (ventaId: string, monto: number, cambios: Record<string, unknown> = {}) => ({
  id_operacion: randomUUID(),
  tipo: 'abono.crear' as const,
  entidad_id: randomUUID(),
  creado_en: '2026-12-05T16:00:00Z',
  datos: {
    venta_id: ventaId,
    monto,
    fecha: '2026-12-05',
    metodo_pago: 'efectivo' as const,
    ...cambios,
  },
});

async function push(identidad: Identidad, operaciones: Array<Record<string, unknown>>) {
  return request(crearApp())
    .post('/api/v1/sync/push')
    .set('Authorization', auth(identidad.token))
    .send({ version_contrato: 1, dispositivo_id: identidad.dispositivoId, operaciones });
}

const resultados = (respuesta: request.Response): Resultado[] =>
  (respuesta.body as { resultados: Resultado[] }).resultados;

async function prepararVenta(
  identidad: Identidad,
  cambios: Record<string, unknown> = {},
) {
  const cliente = await crearCliente(identidad.usuarioId);
  const operacion = operacionVenta(cliente.id, cambios);
  const respuesta = await push(identidad, [operacion]);
  expect(resultados(respuesta)[0]?.resultado).toBe('aceptada');
  return operacion;
}

describe('P-05 — RF-22, RF-23 y RF-24 por /sync', () => {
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

  test('RF-24 CA1/CA2/CA3: saldo descuenta pago inicial y abono vigente, dejando cuota parcial', async () => {
    const identidad = await crearIdentidad();
    const pagoInicialId = randomUUID();
    const venta = await prepararVenta(identidad, {
      pago_inicial: { id: pagoInicialId, monto: 1000, metodo_pago: 'transferencia' },
    });
    const abono = operacionAbono(venta.entidad_id, 1500);
    const obtenido = resultados(await push(identidad, [abono]))[0];

    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      revisar: false,
      registros: {
        venta: { estado: 'abonada', revisar: false },
        cuotas: [
          { numero: 1, monto: 2000, monto_pagado: 1500, estado: 'parcial' },
          { numero: 2, monto: 2000, monto_pagado: 0, estado: 'pendiente' },
        ],
      },
    });
    const vigentes = await Abono.findAll({ where: { ventaId: venta.entidad_id, estado: 'vigente' } });
    expect(vigentes.reduce((suma, item) => suma + Number(item.monto), 0)).toBe(2500);
    expect(5000 - vigentes.reduce((suma, item) => suma + Number(item.monto), 0)).toBe(2500);
  });

  test('RF-23 CA1/CA2: 40,00 cubre cuota antigua de 25,00 y aplica 15,00 a la siguiente', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const abono = operacionAbono(venta.entidad_id, 4000);
    const obtenido = resultados(await push(identidad, [abono]))[0];

    expect(obtenido?.registros?.cuotas).toEqual([
      expect.objectContaining({ numero: 1, monto_pagado: 2500, estado: 'pagada' }),
      expect.objectContaining({ numero: 2, monto_pagado: 1500, estado: 'parcial' }),
    ]);
    expect(obtenido?.registros?.abonos_cuotas).toEqual([
      expect.objectContaining({ abono_id: abono.entidad_id, cuota_id: venta.datos.cuotas[0]?.id, monto_aplicado: 2500 }),
      expect.objectContaining({ abono_id: abono.entidad_id, cuota_id: venta.datos.cuotas[1]?.id, monto_aplicado: 1500 }),
    ]);
    expect(await AbonoCuota.count({ where: { abonoId: abono.entidad_id } })).toBe(2);
  });

  test('RF-22 CA4 y RF-24 CA2: permite adelantar un abono antes del vencimiento', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad, {
      fecha_primera_cuota: '2028-01-31',
      cuotas: [
        { id: randomUUID(), numero: 1, fecha_vencimiento: '2028-01-31', monto: 2500 },
        { id: randomUUID(), numero: 2, fecha_vencimiento: '2028-02-29', monto: 2500 },
      ],
    });
    const obtenido = resultados(await push(identidad, [operacionAbono(venta.entidad_id, 500)]))[0];
    expect(obtenido).toMatchObject({ resultado: 'aceptada' });
    if (!obtenido) throw new Error('resultado_no_disponible');
    expect(obtenido.registros?.cuotas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ numero: 1, monto_pagado: 500, estado: 'parcial' }),
      ]),
    );
  });

  test.each([0, -1])('RF-22 CA1: rechaza monto %i sin persistir abono', async (monto) => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const abono = operacionAbono(venta.entidad_id, monto);
    const respuesta = await push(identidad, [abono]);
    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Abono.count({ where: { id: abono.entidad_id } })).toBe(0);
  });

  test('RF-22 CA5 y RF-51 CA1/CA3: sobrepago sincronizado se acepta para revisar sin saldo a favor', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const abono = operacionAbono(venta.entidad_id, 6000);
    const obtenido = resultados(await push(identidad, [abono]))[0];

    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      revisar: true,
      registros: { abono: { monto: 6000, revisar: true }, venta: { estado: 'pagada', revisar: true } },
    });
    expect(obtenido?.registros?.abonos_cuotas.reduce(
      (suma, aplicacion) => suma + Number(aplicacion.monto_aplicado),
      0,
    )).toBe(5000);
    expect(obtenido?.registros?.cuotas.every(({ monto, monto_pagado }) => monto === monto_pagado)).toBe(true);
  });

  test('RF-24 CA3/CA5/CA6: vencida prevalece y conserva pago parcial y pendiente', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad, {
      fecha_primera_cuota: '2020-01-01',
      cuotas: [
        { id: randomUUID(), numero: 1, fecha_vencimiento: '2020-01-01', monto: 2500 },
        { id: randomUUID(), numero: 2, fecha_vencimiento: '2020-02-01', monto: 2500 },
      ],
    });
    const obtenido = resultados(await push(identidad, [operacionAbono(venta.entidad_id, 1000)]))[0];
    expect(obtenido).toMatchObject({
      registros: {
        venta: { estado: 'vencida' },
        cuotas: [
          { numero: 1, monto: 2500, monto_pagado: 1000, estado: 'vencida' },
          { numero: 2, monto: 2500, monto_pagado: 0, estado: 'vencida' },
        ],
      },
    });
  });

  test('RF-49: lote inválido no escribe, rechazo de negocio permite continuar y se conserva', async () => {
    const identidad = await crearIdentidad();
    const cliente = {
      tipo: 'cliente.crear', id_operacion: randomUUID(), entidad_id: randomUUID(),
      creado_en: new Date().toISOString(), datos: { nombre: 'Prueba', telefono: '+593991234567' },
    };
    expect((await push(identidad, [cliente, {}])).status).toBe(400);
    expect(await Cliente.count({ where: { id: cliente.entidad_id } })).toBe(0);
    const colision = { ...cliente, id_operacion: randomUUID() };
    const venta = operacionVenta(cliente.entidad_id);
    const lote = resultados(await push(identidad, [cliente, colision, venta]));
    expect(lote.map((r) => r.resultado)).toEqual(['aceptada', 'rechazada', 'aceptada']);
    expect(resultados(await push(identidad, [colision]))[0]).toMatchObject({
      resultado: 'duplicada', resultado_original: 'rechazada', codigo: lote[1]?.codigo,
    });
  });

  test('RF-49: límite de cuerpo v1 y recuperación de cursor alterado', async () => {
    const identidad = await crearIdentidad();
    const app = crearApp();
    const enviar = (n: number) => request(app).post('/api/v1/sync/push')
      .set('Authorization', auth(identidad.token)).send({ relleno: 'a'.repeat(n) });
    expect((await enviar(110000)).status).toBe(400);
    const grande = await enviar(5 * 1024 * 1024);
    expect(grande.status).toBe(413);
    expect(grande.body).toMatchObject({ error: { codigo: 'cuerpo_demasiado_grande' } });
    const leer = () => request(app).get('/api/v1/sync/cambios?version_contrato=1')
      .set('Authorization', auth(identidad.token));
    const { siguiente_cursor: cursor } = (await leer()).body as { siguiente_cursor: string };
    for (const sufijo of ['.extra', '=']) {
      const respuesta = await leer().query({ desde: cursor + sufijo });
      expect(respuesta.status).toBe(400);
      expect(respuesta.body).toMatchObject({ error: { codigo: 'cursor_invalido' } });
    }
    expect((await leer().query({ limite: 501 })).body).toMatchObject({ error: { codigo: 'datos_invalidos' } });
    expect((await leer()).status).toBe(200);
  });

  test('RF-49: push y cambios comparten límite por IP y devuelven Retry-After', async () => {
    const app = crearApp();
    for (let i = 0; i < 100; i++) {
      await request(app).get('/api/v1/sync/cambios?version_contrato=1').expect(401);
    }
    const limite = await request(app).post('/api/v1/sync/push').expect(429);
    expect(limite.body).toMatchObject({ error: { codigo: 'limite_solicitudes' } });
    expect(Number(limite.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('RF-48: un rechazo histórico sigue siendo definitivo aunque llegue el cliente', async () => {
    const identidad = await crearIdentidad();
    const clienteId = randomUUID();
    const venta = operacionVenta(clienteId);
    const original = {
      id_operacion: venta.id_operacion, resultado: 'rechazada', resultado_original: null,
      codigo: 'registro_inexistente', motivo: 'El cliente no está disponible',
      comprobante_definitivo: null, revisar: false, registros: null, diferencias: [],
    };
    await OperacionSync.create({
      idOperacion: venta.id_operacion, usuarioId: identidad.usuarioId,
      dispositivoId: identidad.dispositivoId, tipo: venta.tipo, entidadId: venta.entidad_id,
      fechaRecibida: new Date(), resultado: 'rechazada', respuesta: original,
      payloadHash: calcularPayloadHash(venta),
    });
    await Cliente.create({
      id: clienteId, usuarioId: identidad.usuarioId, nombre: 'Prueba', telefono: '+593991234567',
    });
    expect(resultados(await push(identidad, [venta]))[0]).toEqual({
      ...original, resultado: 'duplicada', resultado_original: 'rechazada',
    });
    expect(await Venta.count({ where: { id: venta.entidad_id } })).toBe(0);
    const corregida = { ...venta, id_operacion: randomUUID() };
    expect(resultados(await push(identidad, [corregida]))[0]?.resultado).toBe('aceptada');
  });

  test('RF-48/49: dependencias tardías conservan UUID y solo se aplican una vez', async () => {
    const identidad = await crearIdentidad();
    const cliente = {
      tipo: 'cliente.crear', id_operacion: randomUUID(), entidad_id: randomUUID(),
      creado_en: new Date().toISOString(), datos: { nombre: 'Prueba', telefono: '+593991234567' },
    };
    const venta = operacionVenta(cliente.entidad_id);
    const abono = operacionAbono(venta.entidad_id, 1000);
    const lote = [cliente, venta, abono];
    const temprano = resultados(await push(identidad, [abono, venta]));
    expect(temprano).toHaveLength(2);
    for (const fila of temprano) {
      expect(fila).toMatchObject({
        resultado: 'reintentar', codigo: 'dependencia_pendiente', resultado_original: null,
        registros: null, revisar: false, diferencias: [], comprobante_definitivo: null,
      });
    }
    expect(await OperacionSync.count({ where: { usuarioId: identidad.usuarioId } })).toBe(0);
    const aceptadas = resultados(await push(identidad, lote));
    expect(aceptadas.map((r) => r.resultado)).toEqual(['aceptada', 'aceptada', 'aceptada']);
    expect(resultados(await push(identidad, lote))).toEqual(
      aceptadas.map((r) => ({ ...r, resultado: 'duplicada', resultado_original: 'aceptada' })),
    );
    expect(await Abono.count({ where: { ventaId: venta.entidad_id } })).toBe(1);
    expect(await AbonoCuota.count({ where: { ventaId: venta.entidad_id } })).toBe(1);
  });

  test('RF-24 CA6: el job horario vence cuotas y venta sin requerir un abono', async () => {
    const identidad = await crearIdentidad();
    const hoyMs = Date.now();
    const fechaAyer = new Date(hoyMs - 2 * 86_400_000).toISOString().slice(0, 10);
    const fechaFutura = new Date(hoyMs + 28 * 86_400_000).toISOString().slice(0, 10);
    const venta = await prepararVenta(identidad, {
      fecha_primera_cuota: fechaAyer,
      cuotas: [
        { id: randomUUID(), numero: 1, fecha_vencimiento: fechaAyer, monto: 2500 },
        { id: randomUUID(), numero: 2, fecha_vencimiento: fechaFutura, monto: 2500 },
      ],
    });

    await actualizarVencimientos();

    const cuotas = await Cuota.findAll({ where: { ventaId: venta.entidad_id }, order: [['numero', 'ASC']] });
    const ventaActualizada = await Venta.findByPk(venta.entidad_id);
    expect(cuotas.map(({ estado }) => estado)).toEqual(['vencida', 'pendiente']);
    expect(ventaActualizada?.estado).toBe('vencida');
  });

  test('RF-12/RF-13 y RF-21 CA3: el job conserva las cuotas de una venta anulada', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const ventaId = venta.entidad_id;
    await baseDatos.query(
      "UPDATE ventas SET estado = 'anulada', motivo_anulacion = 'Prueba de historial' WHERE id = :ventaId",
      { replacements: { ventaId } },
    );
    // Simula el paso del vencimiento después de anular, sin depender del reloj de la prueba.
    const where = { ventaId, numero: 1 };
    await Cuota.update({ fechaVencimiento: '2000-01-01', estado: 'pendiente' }, { where });
    const antes = await Cuota.findOne({ where, rejectOnEmpty: true });

    await actualizarVencimientos();

    const despues = await Cuota.findOne({ where, rejectOnEmpty: true });
    expect(despues.estado).toBe('pendiente');
    expect(despues.actualizadoEn).toEqual(antes.actualizadoEn);
    expect((await Venta.findByPk(ventaId))?.estado).toBe('anulada');
  });

  test('RF-24 CA4: pago total cancela recordatorios pendientes de todas las cuotas', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const ids = venta.datos.cuotas.map(({ id }) => id);
    for (const cuotaId of ids) {
      await baseDatos.query(
        `INSERT INTO recordatorios
          (id, usuario_id, cuota_id, fecha_envio, canal, estado, creado_en, actualizado_en)
         VALUES (:id, :usuarioId, :cuotaId, NOW(), 'push', 'pendiente', NOW(), NOW())`,
        { replacements: { id: randomUUID(), usuarioId: identidad.usuarioId, cuotaId } },
      );
    }
    const obtenido = resultados(await push(identidad, [operacionAbono(venta.entidad_id, 5000)]))[0];
    expect(obtenido).toMatchObject({ resultado: 'aceptada', registros: { venta: { estado: 'pagada' } } });
    const filas = await baseDatos.query<{ estado: string }>(
      'SELECT estado FROM recordatorios WHERE usuario_id=:usuarioId ORDER BY cuota_id',
      { replacements: { usuarioId: identidad.usuarioId }, type: QueryTypes.SELECT },
    );
    expect(filas).toHaveLength(2);
    expect(filas.every(({ estado }) => estado === 'cancelado')).toBe(true);
  });

  test('RF-22 CA1 y RF-24 CA1: rechaza abono sobre venta anulada sin efectos parciales', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    await baseDatos.query(
      `UPDATE ventas
       SET estado = 'anulada', motivo_anulacion = 'Anulación sintética de prueba'
       WHERE id = :ventaId`,
      { replacements: { ventaId: venta.entidad_id } },
    );
    const abono = operacionAbono(venta.entidad_id, 1000);
    const obtenido = resultados(await push(identidad, [abono]))[0];
    expect(obtenido).toMatchObject({ resultado: 'rechazada', codigo: 'venta_anulada', registros: null });
    expect(await Abono.count({ where: { id: abono.entidad_id } })).toBe(0);
    expect(await AbonoCuota.count({ where: { abonoId: abono.entidad_id } })).toBe(0);
  });

  test('RF-22 CA1, RF-48 CA2: reenvío es idempotente y no duplica historial ni aplicaciones', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const abono = operacionAbono(venta.entidad_id, 1000);
    const primera = resultados(await push(identidad, [abono]))[0];
    const repetida = resultados(await push(identidad, [abono]))[0];
    expect(primera?.resultado).toBe('aceptada');
    expect(repetida).toMatchObject({ resultado: 'duplicada', resultado_original: 'aceptada' });
    expect(await Abono.count({ where: { id: abono.entidad_id } })).toBe(1);
    expect(await AbonoCuota.count({ where: { abonoId: abono.entidad_id } })).toBe(1);
    expect(await OperacionSync.count({ where: { idOperacion: abono.id_operacion } })).toBe(1);
  });

  test('RF-22 CA1 y RF-05: venta ajena recibe la misma respuesta recuperable sin revelar datos', async () => {
    const propietario = await crearIdentidad();
    const ajeno = await crearIdentidad();
    const venta = await prepararVenta(propietario);
    const abono = operacionAbono(venta.entidad_id, 1000);
    const obtenido = resultados(await push(ajeno, [abono]))[0];
    expect(obtenido).toMatchObject({ resultado: 'reintentar', codigo: 'dependencia_pendiente', registros: null });
    expect(JSON.stringify(obtenido)).not.toContain(propietario.usuarioId);
    expect(await Abono.count({ where: { id: abono.entidad_id } })).toBe(0);
  });

  test('RF-22 CA1, RF-05 y RF-48 CA2: colisión UUID ajena es uniforme, atómica e idempotente', async () => {
    const propietario = await crearIdentidad();
    const ajeno = await crearIdentidad();
    const ventaPropia = await prepararVenta(propietario);
    const ventaAjena = await prepararVenta(ajeno);
    const original = operacionAbono(ventaPropia.entidad_id, 500);
    expect(resultados(await push(propietario, [original]))[0]?.resultado).toBe('aceptada');
    const colision = operacionAbono(ventaAjena.entidad_id, 700);
    colision.entidad_id = original.entidad_id;

    const primera = resultados(await push(ajeno, [colision]))[0];
    const repetida = resultados(await push(ajeno, [colision]))[0];
    expect(primera).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos', registros: null });
    expect(JSON.stringify(primera)).not.toContain(propietario.usuarioId);
    expect(repetida).toMatchObject({ resultado: 'duplicada', resultado_original: 'rechazada' });
    expect(await Abono.count({ where: { id: original.entidad_id } })).toBe(1);
    expect(await AbonoCuota.count({ where: { abonoId: original.entidad_id } })).toBe(1);
  });

  test('RF-23 CA2: historial sync publica abono y sus aplicaciones solo al propietario', async () => {
    const identidad = await crearIdentidad();
    const ajeno = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const abono = operacionAbono(venta.entidad_id, 4000);
    expect(resultados(await push(identidad, [abono]))[0]?.resultado).toBe('aceptada');

    const propia = await request(crearApp())
      .get('/api/v1/sync/cambios?version_contrato=1&limite=500')
      .set('Authorization', auth(identidad.token));
    const extraña = await request(crearApp())
      .get('/api/v1/sync/cambios?version_contrato=1&limite=500')
      .set('Authorization', auth(ajeno.token));
    const cambiosPropios = (propia.body as { cambios: Record<string, Array<{ abono_id?: string; id: string }>> }).cambios;
    const cambiosAjenos = (extraña.body as { cambios: Record<string, Array<{ abono_id?: string; id: string }>> }).cambios;
    expect(cambiosPropios.abonos?.map(({ id }) => id)).toContain(abono.entidad_id);
    expect(cambiosPropios.abonos_cuotas?.filter(({ abono_id }) => abono_id === abono.entidad_id)).toHaveLength(2);
    expect(JSON.stringify(cambiosAjenos)).not.toContain(abono.entidad_id);
  });

  test('RF-23 CA1 y RNF-08: abonos concurrentes serializan saldo y no dejan cuotas sobreaplicadas', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const primero = operacionAbono(venta.entidad_id, 3000);
    const segundo = operacionAbono(venta.entidad_id, 3000);
    const respuestas = await Promise.all([push(identidad, [primero]), push(identidad, [segundo])]);
    const obtenidos = respuestas.map((respuesta) => resultados(respuesta)[0]);

    expect(obtenidos.every((item) => item?.resultado === 'aceptada')).toBe(true);
    expect(obtenidos.filter((item) => item?.revisar)).toHaveLength(1);
    const cuotas = await Cuota.findAll({ where: { ventaId: venta.entidad_id } });
    expect(cuotas.reduce((suma, cuota) => suma + Number(cuota.montoPagado), 0)).toBe(5000);
    expect(cuotas.every((cuota) => Number(cuota.montoPagado) <= Number(cuota.monto))).toBe(true);
    const aplicaciones = await AbonoCuota.findAll({ where: { ventaId: venta.entidad_id } });
    expect(aplicaciones.reduce((suma, aplicacion) => suma + Number(aplicacion.montoAplicado), 0)).toBe(5000);
  });

  test('P0.3 / RF-49: mismo id_operacion con mismo contenido devuelve duplicada; con distinto contenido devuelve conflicto_idempotencia sin bloquear el lote', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const abonoOriginal = operacionAbono(venta.entidad_id, 2000);

    const primero = resultados(await push(identidad, [abonoOriginal]));
    expect(primero[0]?.resultado).toBe('aceptada');

    const reintentoMismoContenido = {
      ...abonoOriginal,
      datos: Object.fromEntries(Object.entries(abonoOriginal.datos).reverse()),
    };
    const segundo = resultados(await push(identidad, [reintentoMismoContenido]));
    expect(segundo[0]?.resultado).toBe('duplicada');
    expect(segundo[0]?.resultado_original).toBe('aceptada');

    const conflicto = {
      ...abonoOriginal,
      entidad_id: randomUUID(),
      datos: { ...abonoOriginal.datos, monto: 5000 },
    };
    const abonoValidoEnLote = operacionAbono(venta.entidad_id, 1000);
    const tercero = resultados(await push(identidad, [conflicto, abonoValidoEnLote]));
    expect(tercero[0]?.resultado).toBe('rechazada');
    expect(tercero[0]?.codigo).toBe('conflicto_idempotencia');
    expect(tercero[1]?.resultado).toBe('aceptada');

    const totalAbonado = await Abono.sum('monto', {
      where: { ventaId: venta.entidad_id, estado: 'vigente', tipo: 'abono' },
    });
    expect(Number(totalAbonado)).toBe(3000);
  });

  test('P0.3: operaciones_sync persiste payload_hash obligatorio (SHA-256) en operaciones aceptadas y rechazadas', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad);
    const abono = operacionAbono(venta.entidad_id, 1500);
    expect(resultados(await push(identidad, [abono]))[0]?.resultado).toBe('aceptada');

    const registro = await OperacionSync.findByPk(abono.id_operacion);
    expect(registro?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('A4 (backend PostgreSQL): abono $20 sobre deuda $100 con respuesta perdida y reintento mantiene 1 abono y saldo $80', async () => {
    const identidad = await crearIdentidad();
    const venta = await prepararVenta(identidad); // deuda pendiente de 10000 - 5000 = 5000? Verificar: 2 cuotas de 5000 -> total deuda 10000 si sin pago inicial, o usamos abono de 2000 sobre deuda de 10000:
    const cliente = await Cliente.create({
      id: randomUUID(),
      usuarioId: identidad.usuarioId,
      nombre: 'Cliente A4',
      telefono: '+593991234568',
    });
    const venta100Id = randomUUID();
    const cuota1Id = randomUUID();
    const cuota2Id = randomUUID();
    const venta100Op = {
      id_operacion: randomUUID(),
      tipo: 'venta.crear' as const,
      entidad_id: venta100Id,
      creado_en: '2026-12-01T10:00:00.000Z',
      datos: {
        modalidad: 'credito' as const,
        fecha: '2026-12-01',
        cliente_id: cliente.id,
        items: [{ id: randomUUID(), concepto: 'Mercadería', cantidad: 1, precio_unitario: 10000 }],
        total: 10000,
        numero_cuotas: 2,
        frecuencia: 'mensual' as const,
        fecha_primera_cuota: '2027-01-01',
        cuotas: [
          { id: cuota1Id, numero: 1, fecha_vencimiento: '2027-01-01', monto: 5000 },
          { id: cuota2Id, numero: 2, fecha_vencimiento: '2027-02-01', monto: 5000 },
        ],
      },
    };
    expect(resultados(await push(identidad, [venta100Op]))[0]?.resultado).toBe('aceptada');
    expect(venta.entidad_id).toBeDefined();

    const abonoOp = operacionAbono(venta100Id, 2000);
    // 1er envío: servidor confirma en PostgreSQL (simulamos que el móvil pierde la respuesta)
    const r1 = resultados(await push(identidad, [abonoOp]))[0];
    expect(r1?.resultado).toBe('aceptada');
    expect(await Abono.count({ where: { ventaId: venta100Id, estado: 'vigente' } })).toBe(1);

    // 2do envío (reintento con mismo id_operacion y contenido): devuelve duplicada + aceptada sin duplicar efecto
    const r2 = resultados(await push(identidad, [abonoOp]))[0];
    expect(r2?.resultado).toBe('duplicada');
    expect(r2?.resultado_original).toBe('aceptada');
    expect(await Abono.count({ where: { ventaId: venta100Id, estado: 'vigente' } })).toBe(1);

    const cuotasDb = await Cuota.findAll({ where: { ventaId: venta100Id } });
    const saldoRestante = cuotasDb.reduce((sum, c) => sum + (Number(c.monto) - Number(c.montoPagado)), 0);
    expect(saldoRestante).toBe(8000);
  });
});
