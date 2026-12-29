import { randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  AbonoCuota,
  Cliente,
  ControlOperacion,
  ControlSolicitud,
  Cuota,
  Dispositivo,
  Egreso,
  OperacionSync,
  Producto,
  Sesion,
  SesionWeb,
  Usuario,
  Venta,
} from '../../src/models/index.js';

const CONTRASENA = 'ClaveValida1!';
const usuariosCreados = new Set<string>();

const crearCuentaConMovil = async () => {
  const hashContrasena = await argon2.hash(CONTRASENA, { type: argon2.argon2id });
  const ahora = new Date();
  const usuario = await Usuario.create({
    id: randomUUID(),
    nombre: 'Comerciante C01',
    negocio: 'Bodega C01',
    correo: `c01-${randomUUID()}@example.com`,
    hashContrasena,
    rol: 'MERCHANT',
    zonaHoraria: 'America/Guayaquil',
    politicaAceptadaEn: ahora,
    terminosAceptadosEn: ahora,
    mayoriaEdadDeclaradaEn: ahora,
  });
  usuariosCreados.add(usuario.id);

  const dispositivoId = randomUUID();
  await Dispositivo.create({
    id: dispositivoId,
    usuarioId: usuario.id,
  });

  const app = crearApp();
  const loginMovil = await request(app)
    .post('/api/v1/auth/login')
    .send({ correo: usuario.correo, contrasena: CONTRASENA, dispositivoId });
  expect(loginMovil.status).toBe(200);
  const tokenMovil = (loginMovil.body as { datos: { sesion: { tokenAcceso: string } } }).datos.sesion
    .tokenAcceso;

  return { app, usuario, dispositivoId, tokenMovil };
};

const loginWebAgent = async (app: ReturnType<typeof crearApp>, correo: string) => {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/v1/web/auth/csrf');
  const csrfPre = (csrfRes.body as { tokenCsrf: string }).tokenCsrf;
  const loginRes = await agent
    .post('/api/v1/web/auth/login')
    .set('x-csrf-token', csrfPre)
    .send({ correo, contrasena: CONTRASENA });
  expect(loginRes.status).toBe(200);
  const csrf = (loginRes.body as { tokenCsrf: string }).tokenCsrf;
  return { agent, csrf };
};

describe('C-01 — Control exclusivo de operaciones financieras móvil ↔ web', () => {
  let baseDatos: ReturnType<typeof obtenerBaseDatos>;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = 'A'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'B'.repeat(32);
    process.env.VERIFICACION_CORREO_SECRET = 'C'.repeat(32);
    process.env.RECOVERY_CODE_SECRET = 'D'.repeat(32);
    process.env.SYNC_CURSOR_SECRET = 'E'.repeat(32);
    process.env.WEB_ORIGEN_PERMITIDO = 'http://localhost:4200';
    baseDatos = obtenerBaseDatos();
    await baseDatos.authenticate();
  });

  afterEach(async () => {
    if (usuariosCreados.size === 0) return;
    const ids = [...usuariosCreados];
    await ControlSolicitud.destroy({ where: { usuarioId: ids } });
    await ControlOperacion.destroy({ where: { usuarioId: ids } });
    await SesionWeb.destroy({ where: { usuarioId: ids } });
    await Sesion.destroy({ where: { usuarioId: ids } });
    await OperacionSync.destroy({ where: { usuarioId: ids } });
    await Dispositivo.destroy({ where: { usuarioId: ids } });
    await AbonoCuota.destroy({ where: { usuarioId: ids } });
    await Abono.destroy({ where: { usuarioId: ids } });
    await Cuota.destroy({ where: { usuarioId: ids } });
    await Venta.destroy({ where: { usuarioId: ids } });
    await Egreso.destroy({ where: { usuarioId: ids } });
    await Producto.destroy({ where: { usuarioId: ids } });
    await Cliente.destroy({ where: { usuarioId: ids } });
    await Usuario.destroy({ where: { id: ids }, force: true });
    usuariosCreados.clear();
  });

  afterAll(async () => {
    await baseDatos.close();
  });

  test('E2E P07-P11: traspaso móvil -> web -> móvil, bloqueo de pestaña obsoleta y ediciones mixtas', async () => {
    const { app, usuario, dispositivoId, tokenMovil } = await crearCuentaConMovil();
    const { agent: web1, csrf: csrf1 } = await loginWebAgent(app, usuario.correo);
    const { agent: web2, csrf: csrf2 } = await loginWebAgent(app, usuario.correo);

    // 1. Estado inicial: móvil activo; la web NO puede crear egresos.
    const estado0 = await web1.get('/api/v1/control/estado');
    expect(estado0.status).toBe(200);
    expect(estado0.body).toMatchObject({ estado: 'movil_activo', titular: 'movil', version: 1 });

    const egresoWebBloqueado = await web1
      .post('/api/v1/web/comercio/egresos')
      .set('x-csrf-token', csrf1)
      .send({ tipo: 'gasto', concepto: 'Luz', monto: 1200, fecha: '2026-12-28' });
    expect(egresoWebBloqueado.status).toBe(409);
    expect((egresoWebBloqueado.body as { error: { codigo: string } }).error.codigo).toBe('control_en_movil');

    // Ediciones no financieras siguen permitidas en web aunque el móvil tenga el control.
    const clienteCreado = await web1
      .post('/api/v1/web/comercio/clientes')
      .set('x-csrf-token', csrf1)
      .send({ nombre: 'Cliente Mixto', telefono: '+593991112233' });
    expect(clienteCreado.status).toBe(201);
    const clienteId = (clienteCreado.body as { cliente: { id: string } }).cliente.id;

    const editarTel = await web1
      .patch(`/api/v1/clientes/${clienteId}`)
      .set('x-csrf-token', csrf1)
      .send({ telefono: '+593991112244' });
    expect(editarTel.status).toBe(200);

    const editarLimiteBloqueado = await web1
      .patch(`/api/v1/clientes/${clienteId}`)
      .set('x-csrf-token', csrf1)
      .send({ limite_credito: 5000 });
    expect(editarLimiteBloqueado.status).toBe(409);

    const prodSinStock = await web1
      .post('/api/v1/productos')
      .set('x-csrf-token', csrf1)
      .send({ nombre: 'Café', precio: 250 });
    expect(prodSinStock.status).toBe(201);
    const prodId = (prodSinStock.body as { producto: { id: string } }).producto.id;

    const prodConStockBloqueado = await web1
      .patch(`/api/v1/productos/${prodId}`)
      .set('x-csrf-token', csrf1)
      .send({ stock: 10 });
    expect(prodConStockBloqueado.status).toBe(409);

    // 2. Dos sesiones web solicitan control en paralelo: solo una gana; idempotencia en repetición.
    const sol1 = randomUUID();
    const sol2 = randomUUID();
    const [r1, r2] = await Promise.all([
      web1.post('/api/v1/control/solicitar-web').set('x-csrf-token', csrf1).send({ solicitud_id: sol1 }),
      web2.post('/api/v1/control/solicitar-web').set('x-csrf-token', csrf2).send({ solicitud_id: sol2 }),
    ]);
    const ganadora = r1.status === 200 ? { res: r1, sol: sol1, web: web1, csrf: csrf1 } : { res: r2, sol: sol2, web: web2, csrf: csrf2 };
    const perdedora = r1.status === 200 ? r2 : r1;
    expect(ganadora.res.status).toBe(200);
    expect(perdedora.status).toBe(409);

    // Repetición idéntica devuelve el mismo estado; otro payload con mismo solicitud_id devuelve 409 conflicto_idempotencia.
    const repite = await ganadora.web
      .post('/api/v1/control/solicitar-web')
      .set('x-csrf-token', ganadora.csrf)
      .send({ solicitud_id: ganadora.sol });
    expect(repite.status).toBe(200);

    // 3. Móvil acepta -> cesion_en_curso -> envía egreso pre-corte -> confirma web.
    const acepta = await request(app)
      .post('/api/v1/control/responder-movil')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({ solicitud_id: ganadora.sol, accion: 'aceptar' });
    expect(acepta.status).toBe(200);
    expect(acepta.body).toMatchObject({ estado: 'cesion_en_curso', titular: 'ninguno' });

    const egreso1Id = randomUUID();
    const pushPreCorte = await request(app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({
        version_contrato: 1,
        dispositivo_id: dispositivoId,
        pre_corte_cesion: true,
        operaciones: [
          {
            id_operacion: randomUUID(),
            tipo: 'egreso.crear',
            entidad_id: egreso1Id,
            creado_en: '2026-12-28T10:00:00Z',
            datos: { tipo: 'gasto', concepto: 'Flete offline', monto: 1500, fecha: '2026-12-28' },
          },
        ],
      });
    expect(pushPreCorte.status).toBe(200);
    expect((pushPreCorte.body as { resultados: Array<{ resultado: string }> }).resultados[0]?.resultado).toBe('aceptada');

    const confirmaWeb = await request(app)
      .post('/api/v1/control/confirmar-web')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({ solicitud_id: ganadora.sol });
    expect(confirmaWeb.status).toBe(200);
    expect(confirmaWeb.body).toMatchObject({ estado: 'web_activo', titular: 'web' });
    const versionWeb = (confirmaWeb.body as { version: number }).version;

    // 4. Web crea segundo egreso con versión vigente; pestaña con versión vieja es rechazada; móvil es rechazado.
    const egresoWebOk = await ganadora.web
      .post('/api/v1/web/comercio/egresos')
      .set('x-csrf-token', ganadora.csrf)
      .set('x-control-version', String(versionWeb))
      .send({ tipo: 'gasto', concepto: 'Internet web', monto: 2000, fecha: '2026-12-28' });
    expect(egresoWebOk.status).toBe(201);

    const pestanaVieja = await ganadora.web
      .post('/api/v1/web/comercio/egresos')
      .set('x-csrf-token', ganadora.csrf)
      .set('x-control-version', String(versionWeb - 1))
      .send({ tipo: 'gasto', concepto: 'Duplicado viejo', monto: 500, fecha: '2026-12-28' });
    expect(pestanaVieja.status).toBe(409);
    expect((pestanaVieja.body as { error: { codigo: string } }).error.codigo).toBe('control_version_obsoleta');

    const pushMovilBloqueado = await request(app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({
        version_contrato: 1,
        dispositivo_id: dispositivoId,
        operaciones: [
          {
            id_operacion: randomUUID(),
            tipo: 'egreso.crear',
            entidad_id: randomUUID(),
            creado_en: '2026-12-28T10:05:00Z',
            datos: { tipo: 'gasto', concepto: 'Bloqueado', monto: 300, fecha: '2026-12-28' },
          },
        ],
      });
    expect(pushMovilBloqueado.status).toBe(200);
    expect((pushMovilBloqueado.body as { resultados: Array<{ resultado: string; codigo: string }> }).resultados[0]).toMatchObject({
      resultado: 'rechazada',
      codigo: 'control_en_web',
    });

    // 5. Devolución web -> móvil, descarga /sync/cambios y confirmación móvil.
    const solDevolver = randomUUID();
    const devolver = await ganadora.web
      .post('/api/v1/control/devolver-movil')
      .set('x-csrf-token', ganadora.csrf)
      .send({ solicitud_id: solDevolver });
    expect(devolver.status).toBe(200);
    expect(devolver.body).toMatchObject({ estado: 'devolucion_en_curso', titular: 'ninguno' });

    const cambios = await request(app)
      .get('/api/v1/sync/cambios?version_contrato=1')
      .set('Authorization', `Bearer ${tokenMovil}`);
    expect(cambios.status).toBe(200);
    expect((cambios.body as { cambios: { egresos: unknown[] } }).cambios.egresos).toHaveLength(2);

    const confirmarMovil = await request(app)
      .post('/api/v1/control/confirmar-movil')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({ solicitud_id: solDevolver });
    expect(confirmarMovil.status).toBe(200);
    expect(confirmarMovil.body).toMatchObject({ estado: 'movil_activo', titular: 'movil' });
  });

  test('C.5: versión móvil incompatible, recuperación web y cobro tardío $100/$80/$50 con $30 en revisión', async () => {
    const { app, usuario, dispositivoId, tokenMovil } = await crearCuentaConMovil();
    const { agent: web, csrf } = await loginWebAgent(app, usuario.correo);

    // 1. Versión antigua simulada bloquea traspaso a web.
    const compat = await request(app)
      .post('/api/v1/control/compatibilidad-movil')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({ compatible: false, version_app: '0.9.0' });
    expect(compat.status).toBe(200);

    const solIncompat = await web
      .post('/api/v1/control/solicitar-web')
      .set('x-csrf-token', csrf)
      .send({ solicitud_id: randomUUID() });
    expect(solIncompat.status).toBe(409);
    expect((solIncompat.body as { error: { codigo: string } }).error.codigo).toBe('version_incompatible');

    // 2. Recuperación desde web ante dispositivo perdido revoca el dispositivo anterior.
    const rec = await web
      .post('/api/v1/control/recuperar-web')
      .set('x-csrf-token', csrf)
      .send({ solicitud_id: randomUUID(), confirmacion_riesgo: true, accion: 'recuperar' });
    expect(rec.status).toBe(200);
    expect(rec.body).toMatchObject({ estado: 'web_activo', titular: 'web', dispositivo_id: null });

    // Escenario cobro tardío: deuda $100 (10000), $50 (5000) ya confirmado en servidor, y celular aislado cobró $80 (8000).
    const cliente = await Cliente.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      nombre: 'Cliente Cobro Tardío',
      telefono: '+593991234567',
    });
    const venta = await Venta.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      clienteId: cliente.id,
      modalidad: 'credito',
      total: 10000,
      fecha: '2026-12-20',
      numeroCuotas: 1,
      frecuencia: 'mensual',
      estado: 'abonada',
    });
    await Cuota.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      ventaId: venta.id,
      numero: 1,
      fechaVencimiento: '2026-12-30',
      monto: 10000,
      montoPagado: 5000,
      estado: 'parcial',
    });
    await Abono.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      ventaId: venta.id,
      monto: 5000,
      fecha: '2026-12-25',
      metodoPago: 'efectivo',
      tipo: 'abono',
      estado: 'vigente',
    });

    const pushTardio = await request(app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({
        version_contrato: 1,
        dispositivo_id: dispositivoId,
        modo_conciliacion: 'tardia',
        operaciones: [
          {
            id_operacion: randomUUID(),
            tipo: 'abono.crear',
            entidad_id: randomUUID(),
            creado_en: '2026-12-24T12:00:00Z',
            datos: {
              venta_id: venta.id,
              monto: 8000,
              fecha: '2026-12-24',
              metodo_pago: 'efectivo',
            },
          },
        ],
      });
    expect(pushTardio.status).toBe(200);
    expect((pushTardio.body as { resultados: Array<{ resultado: string; revisar: boolean }> }).resultados[0]).toMatchObject({
      resultado: 'aceptada',
      revisar: true,
    });
  });
});
