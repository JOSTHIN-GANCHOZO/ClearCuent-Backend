import { randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import { SignJWT } from 'jose';
import { Op } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { Sesion, Usuario } from '../../src/models/index.js';

const PREFIJO_CORREO = 'rf04-logout-jest-';
const CONTRASENA = 'ClaveValida1!';
const SECRETO_ACCESO = 'A'.repeat(32);
const SECRETO_RENOVACION = 'B'.repeat(32);

interface ContextoSesion {
  usuarioId: string;
  sesionId: string;
  dispositivoId: string;
  tokenAcceso: string;
  tokenRenovacion: string;
}

const crearContexto = async (): Promise<ContextoSesion> => {
  const aceptadoEn = new Date();
  const usuario = await Usuario.create({
    id: randomUUID(),
    nombre: 'Usuario Sintetico',
    negocio: 'Negocio Sintetico',
    correo: `${PREFIJO_CORREO}${randomUUID()}@example.com`,
    hashContrasena: await argon2.hash(CONTRASENA, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    }),
    rol: 'MERCHANT',
    zonaHoraria: 'America/Guayaquil',
    politicaAceptadaEn: aceptadoEn,
    terminosAceptadosEn: aceptadoEn,
    mayoriaEdadDeclaradaEn: aceptadoEn,
  });
  const dispositivoId = randomUUID();
  const respuesta = await request(crearApp()).post('/api/v1/auth/login').send({
    correo: usuario.correo,
    contrasena: CONTRASENA,
    dispositivoId,
    tokenExpo: null,
  });
  const datos = respuesta.body as {
    datos: { sesion: { tokenAcceso: string; tokenRenovacion: string } };
  };
  const sesion = await Sesion.findOne({ where: { usuarioId: usuario.id, revocadaEn: null } });
  if (respuesta.status !== 200 || !sesion) throw new Error('No fue posible crear la sesión sintética');
  return {
    usuarioId: usuario.id,
    sesionId: sesion.id,
    dispositivoId,
    tokenAcceso: datos.datos.sesion.tokenAcceso,
    tokenRenovacion: datos.datos.sesion.tokenRenovacion,
  };
};

const firmarAccess = async (
  contexto: ContextoSesion,
  opciones: {
    expirado?: boolean;
    rol?: 'MERCHANT' | 'ADMIN';
    sid?: string;
    sub?: string;
    did?: string;
    tipo?: string;
    iss?: string;
    aud?: string;
    secreto?: string;
  } = {},
): Promise<string> => {
  const ahora = Math.floor(Date.now() / 1000);
  return new SignJWT({
    rol: opciones.rol ?? 'MERCHANT',
    sid: opciones.sid ?? contexto.sesionId,
    did: opciones.did ?? contexto.dispositivoId,
    tipo: opciones.tipo ?? 'access',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(opciones.sub ?? contexto.usuarioId)
    .setIssuer(opciones.iss ?? 'clearcuent-api')
    .setAudience(opciones.aud ?? 'clearcuent-mobile')
    .setJti(randomUUID())
    .setIssuedAt(ahora - 60)
    .setExpirationTime(opciones.expirado ? ahora - 1 : ahora + 900)
    .sign(new TextEncoder().encode(opciones.secreto ?? SECRETO_ACCESO));
};

const logout = (token: string) =>
  request(crearApp()).post('/api/v1/auth/logout').set('Authorization', `Bearer ${token}`);

describe('POST /api/v1/auth/logout — RF-04 parcial', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = SECRETO_ACCESO;
    process.env.JWT_REFRESH_SECRET = SECRETO_RENOVACION;
    await obtenerBaseDatos().authenticate();
  });

  afterAll(async () => {
    await Usuario.destroy({ where: { correo: { [Op.like]: `${PREFIJO_CORREO}%` } } });
    await obtenerBaseDatos().close();
  });

  test('RF-04 CA1: revoca el sid y el refresh deja de ser utilizable', async () => {
    const contexto = await crearContexto();
    expect((await logout(contexto.tokenAcceso)).status).toBe(204);

    const sesion = await Sesion.findByPk(contexto.sesionId);
    expect(sesion?.revocadaEn).toBeInstanceOf(Date);
    const renovacion = await request(crearApp())
      .post('/api/v1/auth/renovar')
      .set('Authorization', `Bearer ${contexto.tokenRenovacion}`);
    expect(renovacion.status).toBe(401);
    expect(renovacion.body).toMatchObject({ error: { codigo: 'sesion_revocada' } });
  });

  test('RF-04 CA1: acepta un access expirado con firma y claims válidos', async () => {
    const contexto = await crearContexto();
    const expirado = await firmarAccess(contexto, { expirado: true });
    expect((await logout(expirado)).status).toBe(204);
    expect((await Sesion.findByPk(contexto.sesionId))?.revocadaEn).toBeInstanceOf(Date);
  });

  test('RF-04 CA1: repetir logout conserva la primera revocación y responde 204', async () => {
    const contexto = await crearContexto();
    expect((await logout(contexto.tokenAcceso)).status).toBe(204);
    const primera = (await Sesion.findByPk(contexto.sesionId))?.revocadaEn?.getTime();
    expect((await logout(contexto.tokenAcceso)).status).toBe(204);
    expect((await Sesion.findByPk(contexto.sesionId))?.revocadaEn?.getTime()).toBe(primera);
  });

  test('RF-04 CA1: logout concurrente produce una única revocación idempotente', async () => {
    const contexto = await crearContexto();
    const respuestas = await Promise.all([logout(contexto.tokenAcceso), logout(contexto.tokenAcceso)]);
    expect(respuestas.map(({ status }) => status)).toEqual([204, 204]);
    expect((await Sesion.findByPk(contexto.sesionId))?.revocadaEn).toBeInstanceOf(Date);
  });

  test('RF-04 CA1: logout concurrente con refresh no deja un access utilizable', async () => {
    const contexto = await crearContexto();
    const [salida, renovacion] = await Promise.all([
      logout(contexto.tokenAcceso),
      request(crearApp())
        .post('/api/v1/auth/renovar')
        .set('Authorization', `Bearer ${contexto.tokenRenovacion}`),
    ]);
    expect(salida.status).toBe(204);
    expect([200, 401]).toContain(renovacion.status);

    if (renovacion.status === 200) {
      const tokenNuevo = (renovacion.body as { datos: { tokenAcceso: string } }).datos.tokenAcceso;
      const usoPosterior = await request(crearApp())
        .post('/api/v1/auth/reauth-perfil')
        .set('Authorization', `Bearer ${tokenNuevo}`)
        .send({ contrasena: CONTRASENA });
      expect(usoPosterior.status).toBe(401);
      expect(usoPosterior.body).toMatchObject({ error: { codigo: 'sesion_revocada' } });
    }
  });

  test('RF-04 CA1/RF-05: un sid ajeno no revoca la sesión autenticada', async () => {
    const contexto = await crearContexto();
    const tokenCruzado = await firmarAccess(contexto, { sid: randomUUID() });
    const respuesta = await logout(tokenCruzado);
    expect(respuesta.status).toBe(401);
    expect(respuesta.body).toMatchObject({ error: { codigo: 'sesion_revocada' } });
    expect((await Sesion.findByPk(contexto.sesionId))?.revocadaEn).toBeNull();
  });

  test('RF-04 CA1: rechaza token malformado y claims con rol no permitido', async () => {
    const malformado = await logout('token-invalido');
    expect(malformado.status).toBe(401);
    expect(malformado.body).toMatchObject({ error: { codigo: 'token_invalido' } });

    const contexto = await crearContexto();
    const admin = await firmarAccess(contexto, { rol: 'ADMIN' });
    const rolNoPermitido = await logout(admin);
    expect(rolNoPermitido.status).toBe(403);
    expect(rolNoPermitido.body).toMatchObject({ error: { codigo: 'acceso_denegado' } });
  });

  test('RF-04 CA1: rechaza firma y claims inválidos sin revocar la sesión', async () => {
    const contexto = await crearContexto();
    const claimsInvalidos = [
      { secreto: 'C'.repeat(32) },
      { iss: 'emisor-ajeno' },
      { aud: 'audiencia-ajena' },
      { tipo: 'refresh' },
    ];

    for (const opciones of claimsInvalidos) {
      const token = await firmarAccess(contexto, opciones);
      const respuesta = await logout(token);
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toMatchObject({ error: { codigo: 'token_invalido' } });
      expect((await Sesion.findByPk(contexto.sesionId))?.revocadaEn).toBeNull();
    }

    for (const opciones of [{ sub: randomUUID() }, { did: randomUUID() }]) {
      const token = await firmarAccess(contexto, opciones);
      const respuesta = await logout(token);
      expect(respuesta.status).toBe(401);
      expect(respuesta.body).toMatchObject({ error: { codigo: 'sesion_revocada' } });
      expect((await Sesion.findByPk(contexto.sesionId))?.revocadaEn).toBeNull();
    }
  });

  test('RF-04 CA1/RF-05: un sid existente de otra identidad no se revoca', async () => {
    const origen = await crearContexto();
    const objetivo = await crearContexto();
    const cruzado = await firmarAccess(origen, { sid: objetivo.sesionId });

    const respuesta = await logout(cruzado);
    expect(respuesta.status).toBe(401);
    expect(respuesta.body).toMatchObject({ error: { codigo: 'sesion_revocada' } });
    expect((await Sesion.findByPk(objetivo.sesionId))?.revocadaEn).toBeNull();
  });

  test('RF-04 CA1: no admite campos en el cuerpo', async () => {
    const contexto = await crearContexto();
    const respuesta = await logout(contexto.tokenAcceso).send({ usuarioId: contexto.usuarioId });
    expect(respuesta.status).toBe(400);
    expect(respuesta.body).toMatchObject({ error: { codigo: 'datos_invalidos' } });
    expect((await Sesion.findByPk(contexto.sesionId))?.revocadaEn).toBeNull();
  });
});
