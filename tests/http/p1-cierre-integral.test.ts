import { randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import * as OTPAuth from 'otpauth';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  AbonoCuota,
  AdminCodigoRecuperacion,
  AdminDesafio2fa,
  AdminTotp,
  AuditoriaEvento,
  Cliente,
  ConciliacionControl,
  ConciliacionMovimiento,
  ControlOperacion,
  ControlSolicitud,
  Cuota,
  Dispositivo,
  inicializarModelos,
  IntentoAutenticacion,
  OperacionSync,
  Sesion,
  SesionWeb,
  Usuario,
  Venta,
} from '../../src/models/index.js';

const CLAVE = 'ClaveValida1!';
const usuarios = new Set<string>();

describe('P1 Integral · P1.2.1, P1.3, P1.5 y P1.6', () => {
  beforeAll(() => {
    inicializarModelos(obtenerBaseDatos());
  });

  afterAll(async () => {
    const ids = [...usuarios];
    if (ids.length > 0) {
      await AuditoriaEvento.destroy({ where: { actorId: ids } });
      await AdminDesafio2fa.destroy({ where: { usuarioId: ids } });
      await AdminCodigoRecuperacion.destroy({ where: { usuarioId: ids } });
      await AdminTotp.destroy({ where: { usuarioId: ids } });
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

  test('P1.2.1 y P1.3: importación desde móvil recuperado deduplicada y regularización de sobrepago en web', async () => {
    const app = crearApp();
    const hashContrasena = await argon2.hash(CLAVE, { type: argon2.argon2id });
    const ahora = new Date();
    const usuario = await Usuario.create({
      id: randomUUID(),
      nombre: 'Comerciante P1',
      negocio: 'Tienda P1',
      correo: `p1-com-${randomUUID().slice(0, 8)}@clearcuent.test`,
      hashContrasena,
      rol: 'MERCHANT',
      zonaHoraria: 'America/Guayaquil',
      politicaAceptadaEn: ahora,
      terminosAceptadosEn: ahora,
      mayoriaEdadDeclaradaEn: ahora,
    });
    usuarios.add(usuario.id);

    const dispId = randomUUID();
    await Dispositivo.create({ id: dispId, usuarioId: usuario.id });
    const loginMovil = await request(app)
      .post('/api/v1/auth/login')
      .send({ correo: usuario.correo, contrasena: CLAVE, dispositivoId: dispId });
    const tokenMovil1 = (loginMovil.body as { datos: { sesion: { tokenAcceso: string } } }).datos.sesion.tokenAcceso;

    const cliente = await Cliente.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      nombre: 'Cliente Sobrepago',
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
      revisar: false,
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
      fecha: '2026-12-21',
      metodoPago: 'efectivo',
      tipo: 'abono',
      estado: 'vigente',
    });

    // Recuperación de emergencia en web -> revoca dispId y exige conciliación.
    const web = request.agent(app);
    const csrfPre = ((await web.get('/api/v1/web/auth/csrf')).body as { tokenCsrf: string }).tokenCsrf;
    const loginWeb = await web
      .post('/api/v1/web/auth/login')
      .set('x-csrf-token', csrfPre)
      .send({ correo: usuario.correo, contrasena: CLAVE });
    const csrf = (loginWeb.body as { tokenCsrf: string }).tokenCsrf;

    await web
      .post('/api/v1/control/recuperar-web')
      .set('x-csrf-token', csrf)
      .send({ solicitud_id: randomUUID(), confirmacion_riesgo: true, accion: 'recuperar', contrasena: CLAVE });

    // El propietario re-autentica el teléfono recuperado y transfiere 1 movimiento pendiente SOLO a conciliación (P1.2.1).
    const disp2Id = randomUUID();
    await Dispositivo.destroy({ where: { usuarioId: usuario.id } });
    await Dispositivo.create({ id: disp2Id, usuarioId: usuario.id });
    const loginMovil2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ correo: usuario.correo, contrasena: CLAVE, dispositivoId: disp2Id });
    const tokenMovil2 = (loginMovil2.body as { datos: { sesion: { tokenAcceso: string } } }).datos.sesion.tokenAcceso;
    void tokenMovil1;

    const opPendId = randomUUID();
    const impMovil1 = await request(app)
      .post('/api/v1/control/conciliacion/importar-movil')
      .set('Authorization', `Bearer ${tokenMovil2}`)
      .send({
        contrasena: CLAVE,
        movimientos: [
          {
            tipo_registro: 'abono',
            referencia_origen: opPendId,
            venta_id: venta.id,
            monto_centavos: 8000,
            fecha_operacion: '2026-12-29',
            metodo_pago: 'efectivo',
          },
        ],
      });
    expect(impMovil1.status).toBe(200);
    // Repetir el mismo opPendId no duplica el movimiento en conciliación.
    const impMovil2 = await request(app)
      .post('/api/v1/control/conciliacion/importar-movil')
      .set('Authorization', `Bearer ${tokenMovil2}`)
      .send({
        contrasena: CLAVE,
        movimientos: [
          {
            tipo_registro: 'abono',
            referencia_origen: opPendId,
            venta_id: venta.id,
            monto_centavos: 8000,
            fecha_operacion: '2026-12-29',
            metodo_pago: 'efectivo',
          },
        ],
      });
    expect(impMovil2.status).toBe(200);
    const movs = (impMovil2.body as { conciliacion: { movimientos: { id: string }[] } }).conciliacion.movimientos;
    expect(movs).toHaveLength(1);

    // P1.3: Resolver el cobro de $80 sobre saldo $50 produce sobrepago ($30 excedente, revisar=true).
    const resSobre = await web
      .post(`/api/v1/control/conciliacion/movimientos/${movs[0]!.id}/resolver`)
      .set('x-csrf-token', csrf)
      .send({ accion: 'registrar_nuevo', venta_id: venta.id });
    expect(resSobre.status).toBe(200);

    const detSobre = await web.get(`/api/v1/web/comercio/ventas/${venta.id}`);
    expect(detSobre.status).toBe(200);
    const vSobre = (detSobre.body as {
      venta: {
        revisar: boolean;
        excedenteTotal: number;
        abonos: { id: string; montoRecibido: number; montoAplicado: number; excedente: number; revisar: boolean }[];
      };
    }).venta;
    expect(vSobre.revisar).toBe(true);
    expect(vSobre.excedenteTotal).toBe(3000);
    const abonoSobrepago = vSobre.abonos.find((a) => a.montoRecibido === 8000)!;
    expect(abonoSobrepago).toMatchObject({ montoRecibido: 8000, montoAplicado: 5000, excedente: 3000, revisar: true });

    // Anular el abono sobrante con motivo obligatorio regulariza el saldo y limpia revisar=false.
    const anularResp = await web
      .post(`/api/v1/web/comercio/abonos/${abonoSobrepago.id}/anular`)
      .set('x-csrf-token', csrf)
      .send({ motivo: 'Cobro duplicado regularizado en caja' });
    expect(anularResp.status).toBe(200);
    const vReg = (anularResp.body as { venta: { revisar: boolean; excedenteTotal: number; saldo: number } }).venta;
    expect(vReg.revisar).toBe(false);
    expect(vReg.excedenteTotal).toBe(0);
    expect(vReg.saldo).toBe(5000);

    // Repetir la anulación sobre el mismo abono es idempotente y mantiene saldo 5000.
    const anularRep = await web
      .post(`/api/v1/web/comercio/abonos/${abonoSobrepago.id}/anular`)
      .set('x-csrf-token', csrf)
      .send({ motivo: 'Reintento idempotente de anulación' });
    expect(anularRep.status).toBe(200);
    expect((anularRep.body as { venta: { saldo: number; revisar: boolean } }).venta).toMatchObject({
      saldo: 5000,
      revisar: false,
    });
  });

  test('P1.5 caducidad: desafío 2FA vencido no emite sesión ni altera estado', async () => {
    const app = crearApp();
    const hashContrasena = await argon2.hash(CLAVE, { type: argon2.argon2id });
    const admin = await Usuario.create({
      id: randomUUID(),
      nombre: 'Admin Caducidad',
      negocio: 'ClearCuent Admin',
      correo: `admin-exp-${randomUUID().slice(0, 8)}@clearcuent.test`,
      hashContrasena,
      rol: 'ADMIN',
      zonaHoraria: 'America/Guayaquil',
      politicaAceptadaEn: new Date(),
      terminosAceptadosEn: new Date(),
      mayoriaEdadDeclaradaEn: new Date(),
    });
    usuarios.add(admin.id);

    const agent = request.agent(app);
    const csrfPre = ((await agent.get('/api/v1/web/auth/csrf')).body as { tokenCsrf: string }).tokenCsrf;
    const l1 = await agent
      .post('/api/v1/web/auth/login')
      .set('x-csrf-token', csrfPre)
      .send({ correo: admin.correo, contrasena: CLAVE });
    const desafio = (l1.body as { desafioToken: string }).desafioToken;

    await AdminDesafio2fa.update(
      { expiraEn: new Date(Date.now() - 60_000) },
      { where: { usuarioId: admin.id } },
    );
    const prepExp = await agent.post('/api/v1/web/auth/admin/2fa/preparar').send({ desafioToken: desafio });
    expect(prepExp.status).toBe(401);
    expect(await SesionWeb.count({ where: { usuarioId: admin.id } })).toBe(0);
  });

  test('P1.5 y P1.6: 2FA obligatorio para ADMIN (QR, TOTP, replay, códigos de recuperación, bloqueo) y bitácora de auditoría', async () => {
    const app = crearApp();
    const hashContrasena = await argon2.hash(CLAVE, { type: argon2.argon2id });
    const admin = await Usuario.create({
      id: randomUUID(),
      nombre: 'Admin P1',
      negocio: 'ClearCuent Admin',
      correo: `admin-p1-${randomUUID().slice(0, 8)}@clearcuent.test`,
      hashContrasena,
      rol: 'ADMIN',
      zonaHoraria: 'America/Guayaquil',
      politicaAceptadaEn: new Date(),
      terminosAceptadosEn: new Date(),
      mayoriaEdadDeclaradaEn: new Date(),
    });
    usuarios.add(admin.id);

    const agent = request.agent(app);
    const csrfPre = ((await agent.get('/api/v1/web/auth/csrf')).body as { tokenCsrf: string }).tokenCsrf;

    // 1. Login ADMIN NO emite cookie de sesión; exige configuración 2FA.
    const l1 = await agent
      .post('/api/v1/web/auth/login')
      .set('x-csrf-token', csrfPre)
      .send({ correo: admin.correo, contrasena: CLAVE });
    expect(l1.status).toBe(200);
    expect(l1.body).toMatchObject({ requiere2fa: true, modo2fa: 'configurar' });
    expect((await agent.get('/api/v1/admin/auditoria')).status).toBe(401);

    const desafio1 = (l1.body as { desafioToken: string }).desafioToken;
    const prep = await agent.post('/api/v1/web/auth/admin/2fa/preparar').send({ desafioToken: desafio1 });
    expect(prep.status).toBe(200);
    const secretoManual = (prep.body as { secretoManual: string; qrDataUrl: string }).secretoManual;
    expect((prep.body as { qrDataUrl: string }).qrDataUrl).toContain('data:image/png;base64,');

    const totp = new OTPAuth.TOTP({
      issuer: 'ClearCuent Admin',
      label: admin.correo,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretoManual),
    });
    const codigoValido = totp.generate();
    const conf = await agent
      .post('/api/v1/web/auth/admin/2fa/confirmar')
      .send({ desafioToken: desafio1, codigoTotp: codigoValido });
    expect(conf.status).toBe(200);
    const codigosRec = (conf.body as { codigosRecuperacion: string[] }).codigosRecuperacion;
    expect(codigosRec).toHaveLength(8);

    // 2. Nuevo login exige 'verificar', rechaza replay del mismo código TOTP, y acepta código de recuperación 1 sola vez.
    const csrfPre2 = ((await agent.get('/api/v1/web/auth/csrf')).body as { tokenCsrf: string }).tokenCsrf;
    const l2 = await agent
      .post('/api/v1/web/auth/login')
      .set('x-csrf-token', csrfPre2)
      .send({ correo: admin.correo, contrasena: CLAVE });
    expect(l2.status).toBe(200);
    expect(l2.body).toMatchObject({ requiere2fa: true, modo2fa: 'verificar' });
    const desafio2 = (l2.body as { desafioToken: string }).desafioToken;

    const replay = await agent
      .post('/api/v1/web/auth/admin/2fa/verificar')
      .send({ desafioToken: desafio2, codigoTotp: codigoValido });
    expect(replay.status).toBe(401);

    const recOk = await agent
      .post('/api/v1/web/auth/admin/2fa/verificar')
      .send({ desafioToken: desafio2, codigoRecuperacion: codigosRec[0] });
    expect(recOk.status).toBe(200);

    // 3. Reutilizar el mismo código de recuperación falla y tras 5 fallos bloquea con 429.
    const csrfPre3 = ((await agent.get('/api/v1/web/auth/csrf')).body as { tokenCsrf: string }).tokenCsrf;
    const l3 = await agent
      .post('/api/v1/web/auth/login')
      .set('x-csrf-token', csrfPre3)
      .send({ correo: admin.correo, contrasena: CLAVE });
    const desafio3 = (l3.body as { desafioToken: string }).desafioToken;

    // Tras 5 intentos fallidos se activa el bloqueo temporal (429 en el siguiente intento).
    for (let i = 0; i < 5; i++) {
      await agent
        .post('/api/v1/web/auth/admin/2fa/verificar')
        .send({ desafioToken: desafio3, codigoRecuperacion: codigosRec[0] });
    }
    const bloq = await agent
      .post('/api/v1/web/auth/admin/2fa/verificar')
      .send({ desafioToken: desafio3, codigoTotp: '000000' });
    expect(bloq.status).toBe(429);

    // P1.6: Consultar auditoría desde la sesión ADMIN válida creada en recOk (antes de l3? No, l3 no emitió sesión, recOk sigue activa!).
    const audit = await agent.get('/api/v1/admin/auditoria').query({ actorRol: 'ADMIN', limite: 20 });
    expect(audit.status).toBe(200);
    const eventos = (audit.body as { eventos: { id: string; accion: string; metadatos: Record<string, unknown> }[] }).eventos;
    expect(eventos.some((e) => e.accion === 'admin.2fa.configurar')).toBe(true);
    expect(eventos.some((e) => e.accion === 'admin.2fa.recuperar')).toBe(true);
    const serializado = JSON.stringify(eventos);
    expect(serializado).not.toContain(secretoManual);
    expect(serializado).not.toContain(codigosRec[0]);
    expect(serializado).not.toContain(CLAVE);

    const det = await agent.get(`/api/v1/admin/auditoria/${eventos[0]!.id}`);
    expect(det.status).toBe(200);

    await IntentoAutenticacion.destroy({ where: { correo: admin.correo } });
  });
});
