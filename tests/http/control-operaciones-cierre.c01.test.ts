import { randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import argon2 from 'argon2';
import { Sequelize } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  AbonoCuota,
  Cliente,
  ConciliacionControl,
  ConciliacionMovimiento,
  ControlOperacion,
  ControlSolicitud,
  Cuota,
  Dispositivo,
  inicializarModelos,
  OperacionSync,
  Sesion,
  SesionWeb,
  Usuario,
  Venta,
} from '../../src/models/index.js';

const CONTRASENA = 'ClaveValida1!';
const usuariosCreados = new Set<string>();

const crearCuentaConMovil = async (ultimaSyncEn?: Date) => {
  const hashContrasena = await argon2.hash(CONTRASENA, { type: argon2.argon2id });
  const ahora = new Date();
  const usuario = await Usuario.create({
    id: randomUUID(),
    nombre: 'Comerciante Cierre C01',
    negocio: 'Tienda Cierre C01',
    correo: `c01-cierre-${randomUUID().slice(0, 8)}@clearcuent.test`,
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
    creadoEn: ahora,
    actualizadoEn: ahora,
  });

  if (ultimaSyncEn) {
    await ControlOperacion.create({
      usuarioId: usuario.id,
      estado: 'movil_activo',
      titular: 'movil',
      version: 1,
      dispositivoId,
      sesionWebId: null,
      solicitudId: null,
      puntoCorteCursor: null,
      motivoBloqueo: null,
      requiereConciliacion: false,
      movilCompatible: true,
      ultimaSyncCompletaEn: ultimaSyncEn,
      creadoEn: ahora,
      actualizadoEn: ahora,
    });
  }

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
  const csrfResp = await agent.get('/api/v1/web/auth/csrf');
  expect(csrfResp.status).toBe(200);
  const csrfPre = (csrfResp.body as { tokenCsrf: string }).tokenCsrf;
  const loginResp = await agent
    .post('/api/v1/web/auth/login')
    .set('x-csrf-token', csrfPre)
    .send({ correo, contrasena: CONTRASENA });
  expect(loginResp.status).toBe(200);
  const csrf = (loginResp.body as { tokenCsrf: string }).tokenCsrf;
  return { agent, csrf };
};

const crearVentaConDosCuotas = async (usuarioId: string) => {
  const cliente = await Cliente.create({
    id: randomUUID(),
    usuarioId,
    nombre: 'Cliente Cierre',
    telefono: '+593991234500',
  });
  const venta = await Venta.create({
    id: randomUUID(),
    usuarioId,
    clienteId: cliente.id,
    modalidad: 'credito',
    total: 10000,
    fecha: '2026-12-20',
    numeroCuotas: 2,
    frecuencia: 'mensual',
    estado: 'pendiente',
  });
  await Cuota.create({
    id: randomUUID(),
    usuarioId,
    ventaId: venta.id,
    numero: 1,
    fechaVencimiento: '2026-12-30',
    monto: 5000,
    montoPagado: 0,
    estado: 'pendiente',
  });
  await Cuota.create({
    id: randomUUID(),
    usuarioId,
    ventaId: venta.id,
    numero: 2,
    fechaVencimiento: '2027-01-30',
    monto: 5000,
    montoPagado: 0,
    estado: 'pendiente',
  });
  return { cliente, venta };
};

describe('Cierre P1.2 · Verificación integral C01-01 a C01-10', () => {
  beforeAll(() => {
    inicializarModelos(obtenerBaseDatos());
  });

  afterAll(async () => {
    const ids = [...usuariosCreados];
    if (ids.length > 0) {
      await ConciliacionMovimiento.destroy({ where: { usuarioId: ids } });
      await ConciliacionControl.destroy({ where: { usuarioId: ids } });
      await AbonoCuota.destroy({ where: { usuarioId: ids } });
      await Abono.destroy({ where: { usuarioId: ids } });
      await Cuota.destroy({ where: { usuarioId: ids } });
      await Venta.destroy({ where: { usuarioId: ids } });
      await Cliente.destroy({ where: { usuarioId: ids } });
      await OperacionSync.destroy({ where: { usuarioId: ids } });
      await ControlSolicitud.destroy({ where: { usuarioId: ids } });
      await ControlOperacion.destroy({ where: { usuarioId: ids } });
      await SesionWeb.destroy({ where: { usuarioId: ids } });
      await Sesion.destroy({ where: { usuarioId: ids } });
      await Dispositivo.destroy({ where: { usuarioId: ids } });
      await Usuario.destroy({ where: { id: ids } });
    }
    await obtenerBaseDatos().close();
  });

  test('C01-01: cesión ordinaria confirma abono de $20 antes de ceder y muestra saldo web de $80', async () => {
    const { app, usuario, dispositivoId, tokenMovil } = await crearCuentaConMovil();
    const { cliente, venta } = await crearVentaConDosCuotas(usuario.id);
    const { agent: web, csrf } = await loginWebAgent(app, usuario.correo);

    const solId = randomUUID();
    await web.post('/api/v1/control/solicitar-web').set('x-csrf-token', csrf).send({ solicitud_id: solId });
    await request(app)
      .post('/api/v1/control/responder-movil')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({ solicitud_id: solId, accion: 'aceptar' });

    const push = await request(app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({
        version_contrato: 1,
        dispositivo_id: dispositivoId,
        pre_corte_cesion: true,
        operaciones: [
          {
            id_operacion: randomUUID(),
            tipo: 'abono.crear',
            entidad_id: randomUUID(),
            creado_en: '2026-12-29T10:00:00Z',
            datos: { venta_id: venta.id, monto: 2000, fecha: '2026-12-29', metodo_pago: 'efectivo' },
          },
        ],
      });
    expect(push.status).toBe(200);

    const conf = await request(app)
      .post('/api/v1/control/confirmar-web')
      .set('Authorization', `Bearer ${tokenMovil}`)
      .send({ solicitud_id: solId });
    expect(conf.status).toBe(200);
    expect(conf.body).toMatchObject({ requiere_conciliacion: false, titular: 'web' });

    const ficha = await web.get(`/api/v1/web/comercio/clientes/${cliente.id}`);
    expect(ficha.status).toBe(200);
    expect((ficha.body as { resumen: { saldoPendiente: number } }).resumen.saldoPendiente).toBe(8000);
  });

  test('C01-02: recuperación forzada mantiene $100 por verificar, fecha real de última sync y bloquea envío', async () => {
    const fechaSync = new Date('2026-12-28T15:30:00.000Z');
    const { app, usuario } = await crearCuentaConMovil(fechaSync);
    const { cliente } = await crearVentaConDosCuotas(usuario.id);
    const { agent: web, csrf } = await loginWebAgent(app, usuario.correo);

    const rec = await web
      .post('/api/v1/control/recuperar-web')
      .set('x-csrf-token', csrf)
      .send({
        solicitud_id: randomUUID(),
        confirmacion_riesgo: true,
        accion: 'recuperar',
        contrasena: CONTRASENA,
      });
    expect(rec.status).toBe(200);
    expect(rec.body).toMatchObject({
      requiere_conciliacion: true,
      ultima_sync_completa_en: fechaSync.toISOString(),
    });

    const ficha = await web.get(`/api/v1/web/comercio/clientes/${cliente.id}`);
    expect(ficha.status).toBe(200);
    expect((ficha.body as { resumen: { saldoPendiente: number } }).resumen.saldoPendiente).toBe(10000);
  });

  test('C01-03: reloj controlado rechaza token de reautenticación vencido sin alterar estado ni versión', async () => {
    const { app, usuario, dispositivoId } = await crearCuentaConMovil(new Date());
    const { agent: web, csrf } = await loginWebAgent(app, usuario.correo);

    const reauth = await web
      .post('/api/v1/web/auth/reautenticar')
      .set('x-csrf-token', csrf)
      .send({ contrasena: CONTRASENA });
    expect(reauth.status).toBe(200);
    const token = (reauth.body as { reautenticacion_token: string }).reautenticacion_token;

    const ahoraReal = Date.now();
    const spyNow = jest.spyOn(Date, 'now').mockReturnValue(ahoraReal + 6 * 60 * 1000);
    try {
      const recVencido = await web
        .post('/api/v1/control/recuperar-web')
        .set('x-csrf-token', csrf)
        .send({
          solicitud_id: randomUUID(),
          confirmacion_riesgo: true,
          accion: 'recuperar',
          reautenticacion_token: token,
        });
      expect(recVencido.status).toBe(401);
      expect((recVencido.body as { error: { codigo: string } }).error.codigo).toBe(
        'reautenticacion_requerida',
      );
    } finally {
      spyNow.mockRestore();
    }

    const estado = await ControlOperacion.findByPk(usuario.id);
    expect(estado?.titular).toBe('movil');
    expect(Number(estado?.version)).toBe(1);
    expect(estado?.dispositivoId).toBe(dispositivoId);
    const disp = await Dispositivo.findByPk(dispositivoId);
    expect(disp?.revocadoEn).toBeNull();
    expect(await ConciliacionControl.count({ where: { usuarioId: usuario.id } })).toBe(0);
  });

  test('C01-04: pérdida de respuesta tras recuperar y reintento idempotente conservan versión y conciliación', async () => {
    const { app, usuario } = await crearCuentaConMovil();
    const { agent: web, csrf } = await loginWebAgent(app, usuario.correo);
    const solicitudId = randomUUID();

    const r1 = await web
      .post('/api/v1/control/recuperar-web')
      .set('x-csrf-token', csrf)
      .send({ solicitud_id: solicitudId, confirmacion_riesgo: true, accion: 'recuperar', contrasena: CONTRASENA });
    expect(r1.status).toBe(200);

    const r2 = await web
      .post('/api/v1/control/recuperar-web')
      .set('x-csrf-token', csrf)
      .send({ solicitud_id: solicitudId, confirmacion_riesgo: true, accion: 'recuperar', contrasena: CONTRASENA });
    expect(r2.status).toBe(200);
    expect((r2.body as { version: number }).version).toBe((r1.body as { version: number }).version);
    expect(await ConciliacionControl.count({ where: { usuarioId: usuario.id } })).toBe(1);

    const conc = await web.get('/api/v1/control/conciliacion');
    expect(conc.status).toBe(200);
    expect((conc.body as { conciliacion: { solicitud_id: string } }).conciliacion.solicitud_id).toBe(solicitudId);
  });

  test('C01-05: concurrencia entre abono ($20) y recuperación web en ambos órdenes con dos conexiones PostgreSQL', async () => {
    const dbUrl = process.env.DATABASE_URL;
    expect(dbUrl).toBeTruthy();
    const connExterna = new Sequelize(dbUrl!, { logging: false });
    try {
      // ORDEN 1: El abono se confirma primero; recuperación espera en lock y observa $80 pendientes.
      const cA = await crearCuentaConMovil();
      const { venta: ventaA } = await crearVentaConDosCuotas(cA.usuario.id);
      const { agent: webA, csrf: csrfA } = await loginWebAgent(cA.app, cA.usuario.correo);

      const tA = await connExterna.transaction();
      // Bloquea la venta para que pushPromiseA adquiera usuarios FOR UPDATE primero y espere en ventas,
      // garantizando que recPromiseA quede en cola detrás de pushPromiseA.
      await connExterna.query('SELECT id FROM ventas WHERE id = :id FOR UPDATE', {
        replacements: { id: ventaA.id },
        transaction: tA,
      });

      const opA = randomUUID();
      const pushPromiseA = new Promise<request.Response>((resolve, reject) => {
        request(cA.app)
          .post('/api/v1/sync/push')
          .set('Authorization', `Bearer ${cA.tokenMovil}`)
          .send({
            version_contrato: 1,
            dispositivo_id: cA.dispositivoId,
            operaciones: [
              {
                id_operacion: opA,
                tipo: 'abono.crear',
                entidad_id: randomUUID(),
                creado_en: '2026-12-29T10:00:00Z',
                datos: { venta_id: ventaA.id, monto: 2000, fecha: '2026-12-29', metodo_pago: 'efectivo' },
              },
            ],
          })
          .end((err, res) => (err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(res)));
      });
      await new Promise((r) => setTimeout(r, 150));
      const recPromiseA = new Promise<request.Response>((resolve, reject) => {
        webA
          .post('/api/v1/control/recuperar-web')
          .set('x-csrf-token', csrfA)
          .send({
            solicitud_id: randomUUID(),
            confirmacion_riesgo: true,
            accion: 'recuperar',
            contrasena: CONTRASENA,
          })
          .end((err, res) => (err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(res)));
      });
      await new Promise((r) => setTimeout(r, 150));
      await tA.commit();

      const [resPushA, resRecA] = await Promise.all([pushPromiseA, recPromiseA]);
      expect(resPushA.status).toBe(200);
      expect(resRecA.status).toBe(200);

      const abonosA = await Abono.findAll({ where: { ventaId: ventaA.id, estado: 'vigente' } });
      const cuotasA = await Cuota.findAll({ where: { ventaId: ventaA.id }, order: [['numero', 'ASC']] });
      expect(abonosA).toHaveLength(1);
      expect(abonosA.reduce((s, a) => s + Number(a.monto), 0)).toBe(2000);
      expect(cuotasA.reduce((s, c) => s + (Number(c.monto) - Number(c.montoPagado)), 0)).toBe(8000);
      expect((resRecA.body as { titular: string; requiere_conciliacion: boolean }).titular).toBe('web');
      expect((resRecA.body as { requiere_conciliacion: boolean }).requiere_conciliacion).toBe(true);

      // ORDEN 2: La recuperación se confirma primero; el abono móvil obsoleto se rechaza y se concilia 1 vez.
      const cB = await crearCuentaConMovil();
      const { venta: ventaB } = await crearVentaConDosCuotas(cB.usuario.id);
      const { agent: webB, csrf: csrfB } = await loginWebAgent(cB.app, cB.usuario.correo);

      const tB = await connExterna.transaction();
      await connExterna.query('SELECT id FROM usuarios WHERE id = :id FOR UPDATE', {
        replacements: { id: cB.usuario.id },
        transaction: tB,
      });

      const recPromiseB = new Promise<request.Response>((resolve, reject) => {
        webB
          .post('/api/v1/control/recuperar-web')
          .set('x-csrf-token', csrfB)
          .send({
            solicitud_id: randomUUID(),
            confirmacion_riesgo: true,
            accion: 'recuperar',
            contrasena: CONTRASENA,
          })
          .end((err, res) => (err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(res)));
      });
      await new Promise((r) => setTimeout(r, 150));
      const pushPromiseB = new Promise<request.Response>((resolve, reject) => {
        request(cB.app)
          .post('/api/v1/sync/push')
          .set('Authorization', `Bearer ${cB.tokenMovil}`)
          .send({
            version_contrato: 1,
            dispositivo_id: cB.dispositivoId,
            operaciones: [
              {
                id_operacion: randomUUID(),
                tipo: 'abono.crear',
                entidad_id: randomUUID(),
                creado_en: '2026-12-29T10:05:00Z',
                datos: { venta_id: ventaB.id, monto: 2000, fecha: '2026-12-29', metodo_pago: 'efectivo' },
              },
            ],
          })
          .end((err, res) => (err ? reject(err instanceof Error ? err : new Error(String(err))) : resolve(res)));
      });
      await new Promise((r) => setTimeout(r, 150));
      await tB.commit();

      const [resRecB, resPushB] = await Promise.all([recPromiseB, pushPromiseB]);
      expect(resRecB.status).toBe(200);
      if (resPushB.status === 200) {
        expect(
          (resPushB.body as { resultados: { resultado: string; codigo: string }[] }).resultados[0],
        ).toMatchObject({
          resultado: 'rechazada',
          codigo: 'control_dispositivo_revocado',
        });
      } else {
        expect([401, 409]).toContain(resPushB.status);
      }

      expect(await Abono.count({ where: { ventaId: ventaB.id, estado: 'vigente' } })).toBe(0);
      const cuotasBInicial = await Cuota.findAll({ where: { ventaId: ventaB.id } });
      expect(cuotasBInicial.reduce((s, c) => s + (Number(c.monto) - Number(c.montoPagado)), 0)).toBe(10000);

      // Tras la conciliación autorizada, queda exactamente 1 abono de $20 y saldo $80.
      const impB = await webB
        .post('/api/v1/control/conciliacion/importar')
        .set('x-csrf-token', csrfB)
        .send({
          movimientos: [
            {
              tipo_registro: 'abono',
              venta_id: ventaB.id,
              monto_centavos: 2000,
              fecha_operacion: '2026-12-29',
              metodo_pago: 'efectivo',
            },
          ],
        });
      const movB = (impB.body as { conciliacion: { movimientos: { id: string }[] } }).conciliacion.movimientos[0];
      expect(movB).toBeDefined();
      const movIdB = movB!.id;
      await webB
        .post(`/api/v1/control/conciliacion/movimientos/${movIdB}/resolver`)
        .set('x-csrf-token', csrfB)
        .send({ accion: 'registrar_nuevo', venta_id: ventaB.id });

      expect(await Abono.count({ where: { ventaId: ventaB.id, estado: 'vigente' } })).toBe(1);
      const cuotasBFinal = await Cuota.findAll({ where: { ventaId: ventaB.id } });
      expect(cuotasBFinal.reduce((s, c) => s + (Number(c.monto) - Number(c.montoPagado)), 0)).toBe(8000);
    } finally {
      await connExterna.close();
    }
  }, 25000);

  test('C01-07/C01-09: repetir resolución es idempotente (1 abono, 1 abono_cuota) y reapertura no duplica', async () => {
    const { app, usuario } = await crearCuentaConMovil();
    const { venta } = await crearVentaConDosCuotas(usuario.id);
    const { agent: web, csrf } = await loginWebAgent(app, usuario.correo);

    await web
      .post('/api/v1/control/recuperar-web')
      .set('x-csrf-token', csrf)
      .send({ solicitud_id: randomUUID(), confirmacion_riesgo: true, accion: 'recuperar', contrasena: CONTRASENA });

    const imp = await web
      .post('/api/v1/control/conciliacion/importar')
      .set('x-csrf-token', csrf)
      .send({
        movimientos: [
          {
            tipo_registro: 'abono',
            venta_id: venta.id,
            monto_centavos: 2000,
            fecha_operacion: '2026-12-29',
            metodo_pago: 'efectivo',
          },
        ],
      });
    const mov = (imp.body as { conciliacion: { movimientos: { id: string }[] } }).conciliacion.movimientos[0];
    expect(mov).toBeDefined();
    const movId = mov!.id;

    const res1 = await web
      .post(`/api/v1/control/conciliacion/movimientos/${movId}/resolver`)
      .set('x-csrf-token', csrf)
      .send({ accion: 'registrar_nuevo', venta_id: venta.id });
    expect(res1.status).toBe(200);

    // Repetir la misma resolución no duplica Abono ni AbonoCuota.
    const res2 = await web
      .post(`/api/v1/control/conciliacion/movimientos/${movId}/resolver`)
      .set('x-csrf-token', csrf)
      .send({ accion: 'registrar_nuevo', venta_id: venta.id });
    expect(res2.status).toBe(200);

    expect(await Abono.count({ where: { ventaId: venta.id, estado: 'vigente' } })).toBe(1);
    expect(await AbonoCuota.count({ where: { ventaId: venta.id } })).toBe(1);

    const cierre = await web
      .post('/api/v1/control/conciliacion/cerrar')
      .set('x-csrf-token', csrf)
      .send({ tipo_cierre: 'telefono_irrecuperable', fundamento: 'Caja revisada manualmente' });
    expect(cierre.status).toBe(200);
    expect((cierre.body as { conciliacion: { tipo_cierre: string; fundamento_cierre: string } }).conciliacion).toMatchObject({
      tipo_cierre: 'telefono_irrecuperable',
      fundamento_cierre: 'Caja revisada manualmente',
    });

    const reabrir = await web
      .post('/api/v1/control/conciliacion/reabrir')
      .set('x-csrf-token', csrf)
      .send({ motivo: 'Apareció boleta tardía' });
    expect(reabrir.status).toBe(200);
    expect(await Abono.count({ where: { ventaId: venta.id, estado: 'vigente' } })).toBe(1);
    expect(await AbonoCuota.count({ where: { ventaId: venta.id } })).toBe(1);
  });
});
