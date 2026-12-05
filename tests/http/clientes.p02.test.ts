import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, describe, expect, test } from '@jest/globals';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { Cliente, Dispositivo, OperacionSync, Sesion, Usuario } from '../../src/models/index.js';
import { crearTokenAcceso } from '../../src/services/tokens.service.js';

const SECRETO_ACCESO = 'A'.repeat(32);
const SECRETO_RENOVACION = 'B'.repeat(32);
const SECRETO_CURSOR = 'C'.repeat(32);
const usuariosCreados: string[] = [];

type Identidad = {
  usuarioId: string;
  dispositivoId: string;
  token: string;
};

type CuerpoError = { error: { codigo: string } };
type CuerpoPush = {
  resultados: Array<{
    id_operacion: string;
    resultado: string;
    resultado_original: string | null;
    codigo: string | null;
    registros: { cliente: Record<string, unknown> } | null;
  }>;
};
type CuerpoCambios = {
  cambios: { clientes: Array<{ id: string; nombre: string }> };
  siguiente_cursor: string;
  hay_mas: boolean;
};
type CuerpoPatch = { cliente: Record<string, unknown> };

const cuerpoError = (valor: unknown): CuerpoError => valor as CuerpoError;
const cuerpoPush = (valor: unknown): CuerpoPush => valor as CuerpoPush;
const cuerpoCambios = (valor: unknown): CuerpoCambios => valor as CuerpoCambios;
const cuerpoPatch = (valor: unknown): CuerpoPatch => valor as CuerpoPatch;

async function crearIdentidad(rol: 'MERCHANT' | 'ADMIN' = 'MERCHANT'): Promise<Identidad> {
  const usuarioId = randomUUID();
  const dispositivoId = randomUUID();
  const sesionId = randomUUID();
  const ahora = new Date();
  await Usuario.create({
    id: usuarioId,
    nombre: 'Persona sintética',
    negocio: 'Negocio sintético',
    correo: `p02-${usuarioId}@example.com`,
    hashContrasena: 'hash-sintetico-no-real',
    rol,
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
  const acceso = await crearTokenAcceso({
    usuarioId,
    rol,
    sesionId,
    dispositivoId,
    ahora,
  });
  return { usuarioId, dispositivoId, token: acceso.tokenAcceso };
}

const auth = (token: string): string => `Bearer ${token}`;

const datosCliente = (nombre = 'Ana Cliente') => ({
  nombre,
  telefono: '+593991234567',
  direccion: 'Quito',
  notas: 'Cliente sintético',
});

async function crearCliente(usuarioId: string, cambios: Partial<ReturnType<typeof datosCliente>> = {}) {
  return Cliente.create({ id: randomUUID(), usuarioId, ...datosCliente(), ...cambios });
}

describe('P-02 — RF-09, RF-10 y RF-11', () => {
  const baseDatos = obtenerBaseDatos();
  const entornoAnterior = {
    node: process.env.NODE_ENV,
    access: process.env.JWT_ACCESS_SECRET,
    refresh: process.env.JWT_REFRESH_SECRET,
    cursor: process.env.SYNC_CURSOR_SECRET,
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = SECRETO_ACCESO;
    process.env.JWT_REFRESH_SECRET = SECRETO_RENOVACION;
    process.env.SYNC_CURSOR_SECRET = SECRETO_CURSOR;
    await baseDatos.authenticate();
  });

  afterEach(async () => {
    if (usuariosCreados.length > 0) {
      await Usuario.destroy({ where: { id: usuariosCreados.splice(0) } });
    }
  });

  afterAll(async () => {
    process.env.NODE_ENV = entornoAnterior.node;
    process.env.JWT_ACCESS_SECRET = entornoAnterior.access;
    process.env.JWT_REFRESH_SECRET = entornoAnterior.refresh;
    process.env.SYNC_CURSOR_SECRET = entornoAnterior.cursor;
    await baseDatos.close();
  });

  test('RF-09 CA1/CA4: /sync/push crea el cliente y el replay es idempotente', async () => {
    const identidad = await crearIdentidad();
    const idOperacion = randomUUID();
    const entidadId = randomUUID();
    const cuerpo = {
      version_contrato: 1,
      dispositivo_id: identidad.dispositivoId,
      operaciones: [{
        id_operacion: idOperacion,
        tipo: 'cliente.crear',
        entidad_id: entidadId,
        creado_en: new Date().toISOString(),
        datos: datosCliente(),
      }],
    };

    const primera = await request(crearApp())
      .post('/api/v1/sync/push')
      .set('Authorization', auth(identidad.token))
      .send(cuerpo);
    const repetida = await request(crearApp())
      .post('/api/v1/sync/push')
      .set('Authorization', auth(identidad.token))
      .send(cuerpo);

    expect(primera.status).toBe(200);
    expect(cuerpoPush(primera.body as unknown).resultados[0]).toMatchObject({
      id_operacion: idOperacion,
      resultado: 'aceptada',
      resultado_original: null,
      registros: { cliente: { id: entidadId, usuario_id: identidad.usuarioId, ...datosCliente() } },
    });
    expect(cuerpoPush(repetida.body as unknown).resultados[0]).toMatchObject({
      resultado: 'duplicada',
      resultado_original: 'aceptada',
    });
    expect(await Cliente.count({ where: { id: entidadId } })).toBe(1);
    expect(await OperacionSync.count({ where: { idOperacion } })).toBe(1);
  });

  test('RF-09/RF-48: dos reenvíos concurrentes reciben aceptada y duplicada sin 500', async () => {
    const identidad = await crearIdentidad();
    const cuerpo = {
      version_contrato: 1,
      dispositivo_id: identidad.dispositivoId,
      operaciones: [{
        id_operacion: randomUUID(),
        tipo: 'cliente.crear',
        entidad_id: randomUUID(),
        creado_en: new Date().toISOString(),
        datos: datosCliente('Concurrente'),
      }],
    };
    const app = crearApp();
    const [primera, segunda] = await Promise.all([
      request(app).post('/api/v1/sync/push').set('Authorization', auth(identidad.token)).send(cuerpo),
      request(app).post('/api/v1/sync/push').set('Authorization', auth(identidad.token)).send(cuerpo),
    ]);
    expect([primera.status, segunda.status]).toEqual([200, 200]);
    expect(
      [
        cuerpoPush(primera.body as unknown).resultados[0]?.resultado,
        cuerpoPush(segunda.body as unknown).resultados[0]?.resultado,
      ].sort(),
    ).toEqual(['aceptada', 'duplicada']);
  });

  test('RF-09 CA2: rechaza lote repetido, versión no soportada y teléfono no E.164', async () => {
    const identidad = await crearIdentidad();
    const operacion = {
      id_operacion: randomUUID(), tipo: 'cliente.crear', entidad_id: randomUUID(),
      creado_en: new Date().toISOString(), datos: datosCliente(),
    };
    const app = crearApp();
    const repetido = await request(app).post('/api/v1/sync/push')
      .set('Authorization', auth(identidad.token))
      .send({ version_contrato: 1, dispositivo_id: identidad.dispositivoId, operaciones: [operacion, operacion] });
    const version = await request(app).post('/api/v1/sync/push')
      .set('Authorization', auth(identidad.token))
      .send({ version_contrato: 2, dispositivo_id: identidad.dispositivoId, operaciones: [operacion] });
    const telefono = await request(app).post('/api/v1/sync/push')
      .set('Authorization', auth(identidad.token))
      .send({ version_contrato: 1, dispositivo_id: identidad.dispositivoId, operaciones: [{ ...operacion, datos: { ...datosCliente(), telefono: '0991234567' } }] });

    expect(repetido.status).toBe(400);
    expect(cuerpoError(repetido.body as unknown).error.codigo).toBe('lote_invalido');
    expect(version.status).toBe(400);
    expect(cuerpoError(version.body as unknown).error.codigo).toBe('version_no_soportada');
    expect(telefono.status).toBe(400);
    expect(cuerpoError(telefono.body as unknown).error.codigo).toBe('lote_invalido');
  });

  test('RF-09 seguridad: un dispositivo distinto revoca y una colisión ajena no revela el cliente', async () => {
    const propia = await crearIdentidad();
    const ajena = await crearIdentidad();
    const clienteAjeno = await crearCliente(ajena.usuarioId);
    const base = {
      version_contrato: 1,
      operaciones: [{ id_operacion: randomUUID(), tipo: 'cliente.crear', entidad_id: clienteAjeno.id, creado_en: new Date().toISOString(), datos: datosCliente('Otro') }],
    };
    const dispositivo = await request(crearApp()).post('/api/v1/sync/push')
      .set('Authorization', auth(propia.token))
      .send({ ...base, dispositivo_id: randomUUID() });
    const colision = await request(crearApp()).post('/api/v1/sync/push')
      .set('Authorization', auth(propia.token))
      .send({ ...base, dispositivo_id: propia.dispositivoId });

    expect(dispositivo.status).toBe(401);
    expect(cuerpoError(dispositivo.body as unknown).error.codigo).toBe('sesion_revocada');
    expect(colision.status).toBe(200);
    expect(cuerpoPush(colision.body as unknown).resultados[0]).toMatchObject({ resultado: 'rechazada', codigo: 'registro_inexistente' });
  });

  test('RF-10 CA1-CA2: cambios pagina, aísla cuentas y valida el cursor', async () => {
    const identidad = await crearIdentidad();
    const ajena = await crearIdentidad();
    await crearCliente(identidad.usuarioId, { nombre: 'Ana' });
    await crearCliente(identidad.usuarioId, { nombre: 'Bea', telefono: '+593992345678' });
    const clienteAjeno = await crearCliente(ajena.usuarioId, { nombre: 'No visible' });
    const app = crearApp();
    const pagina1 = await request(app).get('/api/v1/sync/cambios?version_contrato=1&limite=1')
      .set('Authorization', auth(identidad.token));
    const cuerpoPagina1 = cuerpoCambios(pagina1.body as unknown);
    const pagina2 = await request(app).get(`/api/v1/sync/cambios?version_contrato=1&limite=1&desde=${encodeURIComponent(cuerpoPagina1.siguiente_cursor)}`)
      .set('Authorization', auth(identidad.token));
    const alterado = await request(app).get(`/api/v1/sync/cambios?version_contrato=1&desde=${encodeURIComponent(`${cuerpoPagina1.siguiente_cursor}x`)}`)
      .set('Authorization', auth(identidad.token));
    const cuerpoPagina2 = cuerpoCambios(pagina2.body as unknown);
    const cruzado = await request(app).get(`/api/v1/sync/cambios?version_contrato=1&desde=${encodeURIComponent(cuerpoPagina2.siguiente_cursor)}`)
      .set('Authorization', auth(ajena.token));

    expect(pagina1.status).toBe(200);
    expect(cuerpoPagina1.hay_mas).toBe(true);
    expect(cuerpoPagina2.hay_mas).toBe(false);
    const ids = [...cuerpoPagina1.cambios.clientes, ...cuerpoPagina2.cambios.clientes].map((cliente) => cliente.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(clienteAjeno.id);
    expect(cuerpoError(alterado.body as unknown).error.codigo).toBe('cursor_invalido');
    expect(cuerpoError(cruzado.body as unknown).error.codigo).toBe('cursor_invalido');
  });

  test('RF-10 incremental: un cursor confirmado obtiene cambios posteriores', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const app = crearApp();
    const inicial = await request(app).get('/api/v1/sync/cambios?version_contrato=1')
      .set('Authorization', auth(identidad.token));
    await cliente.update({ nombre: 'Actualizado después del cursor' });
    const incremental = await request(app)
      .get(`/api/v1/sync/cambios?version_contrato=1&desde=${encodeURIComponent(cuerpoCambios(inicial.body as unknown).siguiente_cursor)}`)
      .set('Authorization', auth(identidad.token));

    expect(cuerpoCambios(inicial.body as unknown).hay_mas).toBe(false);
    expect(cuerpoCambios(incremental.body as unknown).cambios.clientes).toEqual([
      expect.objectContaining({ id: cliente.id, nombre: 'Actualizado después del cursor' }),
    ]);
  });

  test('RF-11 CA1-CA2: PATCH parcial conserva identidad, permite duplicado y limpia opcionales', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const otro = await crearCliente(identidad.usuarioId, { telefono: '+593992345678' });
    const creadoEn = cliente.creadoEn.toISOString();
    const respuesta = await request(crearApp()).patch(`/api/v1/clientes/${cliente.id}`)
      .set('Authorization', auth(identidad.token))
      .send({ nombre: 'Nombre editado', telefono: otro.telefono, direccion: null, notas: null });

    expect(respuesta.status).toBe(200);
    expect(cuerpoPatch(respuesta.body as unknown).cliente).toMatchObject({
      id: cliente.id,
      usuario_id: identidad.usuarioId,
      nombre: 'Nombre editado',
      telefono: otro.telefono,
      direccion: null,
      notas: null,
      creado_en: creadoEn,
    });
  });

  test('RF-11 CA3/seguridad: PATCH inválido es 400 e inexistente o ajeno es el mismo 404', async () => {
    const identidad = await crearIdentidad();
    const ajena = await crearIdentidad();
    const clienteAjeno = await crearCliente(ajena.usuarioId);
    const app = crearApp();
    const vacio = await request(app).patch(`/api/v1/clientes/${randomUUID()}`)
      .set('Authorization', auth(identidad.token)).send({});
    const desconocido = await request(app).patch(`/api/v1/clientes/${randomUUID()}`)
      .set('Authorization', auth(identidad.token)).send({ nombre: 'Ana', rol: 'ADMIN' });
    const inexistente = await request(app).patch(`/api/v1/clientes/${randomUUID()}`)
      .set('Authorization', auth(identidad.token)).send({ nombre: 'Ana' });
    const ajeno = await request(app).patch(`/api/v1/clientes/${clienteAjeno.id}`)
      .set('Authorization', auth(identidad.token)).send({ nombre: 'Ana' });
    const sinToken = await request(app).patch(`/api/v1/clientes/${clienteAjeno.id}`).send({ nombre: 'Ana' });

    expect(vacio.status).toBe(400);
    expect(desconocido.status).toBe(400);
    expect(inexistente.status).toBe(404);
    expect(ajeno.status).toBe(404);
    expect(ajeno.body).toEqual(inexistente.body);
    expect(sinToken.status).toBe(401);
  });

  test('RF-11 autorización: ADMIN no accede a clientes comerciales', async () => {
    const admin = await crearIdentidad('ADMIN');
    const respuesta = await request(crearApp()).patch(`/api/v1/clientes/${randomUUID()}`)
      .set('Authorization', auth(admin.token)).send({ nombre: 'No permitido' });
    expect(respuesta.status).toBe(403);
  });

  test('RF-14 CA1-CA2: pausa y reactiva recordatorios mediante PATCH confirmado', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const app = crearApp();

    const pausado = await request(app).patch(`/api/v1/clientes/${cliente.id}`)
      .set('Authorization', auth(identidad.token)).send({ recordatorios_activos: false });
    const reactivado = await request(app).patch(`/api/v1/clientes/${cliente.id}`)
      .set('Authorization', auth(identidad.token)).send({ recordatorios_activos: true });

    expect(pausado.status).toBe(200);
    expect(cuerpoPatch(pausado.body as unknown).cliente.recordatorios_activos).toBe(false);
    expect(reactivado.status).toBe(200);
    expect(cuerpoPatch(reactivado.body as unknown).cliente.recordatorios_activos).toBe(true);
  });

  test('RF-14 CA3: rechaza recordatorios no booleanos y oculta clientes ajenos', async () => {
    const identidad = await crearIdentidad();
    const ajena = await crearIdentidad();
    const clienteAjeno = await crearCliente(ajena.usuarioId);
    const app = crearApp();

    const invalido = await request(app).patch(`/api/v1/clientes/${clienteAjeno.id}`)
      .set('Authorization', auth(identidad.token)).send({ recordatorios_activos: 'false' });
    const ajeno = await request(app).patch(`/api/v1/clientes/${clienteAjeno.id}`)
      .set('Authorization', auth(identidad.token)).send({ recordatorios_activos: false });

    expect(invalido.status).toBe(400);
    expect(ajeno.status).toBe(404);
  });
});
