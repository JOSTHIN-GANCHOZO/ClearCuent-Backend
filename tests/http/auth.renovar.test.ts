import { createHash, randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { Op } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { AuditoriaEvento, Dispositivo, Sesion, Usuario } from '../../src/models/index.js';

const PREFIJO_CORREO = 'rf02-renovar-jest-';
const CONTRASENA = 'ClaveValida1!';
const SECRETO_ACCESO = 'A'.repeat(32);
const SECRETO_RENOVACION = 'B'.repeat(32);
const EMISOR = 'clearcuent-api';
const AUDIENCIA = 'clearcuent-mobile';

interface CuerpoError {
  error: {
    codigo: string;
    mensaje: string;
    detalles: unknown[];
  };
}

interface CuerpoLogin {
  datos: {
    sesion: {
      tokenAcceso: string;
      tokenRenovacion: string;
      dispositivoId: string;
    };
  };
}

interface CuerpoRenovacion {
  datos: {
    tokenAcceso: string;
    accesoExpiraEn: string;
    tokenRenovacion?: string;
    renovacionExpiraEn?: string;
  };
}

interface ContextoSesion {
  usuario: Usuario;
  sesion: Sesion;
  dispositivo: Dispositivo;
  tokenAcceso: string;
  tokenRenovacion: string;
}

const cuerpoError = (body: unknown): CuerpoError => body as CuerpoError;
const cuerpoLogin = (body: unknown): CuerpoLogin => body as CuerpoLogin;
const cuerpoRenovacion = (body: unknown): CuerpoRenovacion => body as CuerpoRenovacion;

const correoSintetico = (): string => `${PREFIJO_CORREO}${randomUUID()}@example.com`;

const crearUsuario = async (rol: 'MERCHANT' | 'ADMIN' = 'MERCHANT'): Promise<Usuario> => {
  const aceptadoEn = new Date();
  return Usuario.create({
    id: randomUUID(),
    nombre: 'Usuario Sintetico',
    negocio: 'Negocio Sintetico',
    correo: correoSintetico(),
    hashContrasena: await argon2.hash(CONTRASENA, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    }),
    rol,
    zonaHoraria: 'America/Guayaquil',
    politicaAceptadaEn: aceptadoEn,
    terminosAceptadosEn: aceptadoEn,
    mayoriaEdadDeclaradaEn: aceptadoEn,
  });
};

const crearContextoSesion = async (): Promise<ContextoSesion> => {
  const usuario = await crearUsuario();
  const dispositivoId = randomUUID();
  const respuesta = await request(crearApp()).post('/api/v1/auth/login').send({
    correo: usuario.correo,
    contrasena: CONTRASENA,
    dispositivoId,
    tokenExpo: null,
  });
  if (respuesta.status !== 200) {
    throw new Error(`No fue posible preparar la sesión sintética: ${respuesta.status}`);
  }

  const tokens = cuerpoLogin(respuesta.body as unknown).datos.sesion;
  const sesion = await Sesion.findOne({ where: { usuarioId: usuario.id, revocadaEn: null } });
  const dispositivo = await Dispositivo.findByPk(dispositivoId);
  if (!sesion || !dispositivo) {
    throw new Error('La sesión sintética no quedó persistida');
  }

  return {
    usuario,
    sesion,
    dispositivo,
    tokenAcceso: tokens.tokenAcceso,
    tokenRenovacion: tokens.tokenRenovacion,
  };
};

const firmarRefresh = async (sobrescrituras: Record<string, unknown> = {}): Promise<string> => {
  const ahora = Math.floor(Date.now() / 1000);
  const payload = {
    sub: randomUUID(),
    sid: randomUUID(),
    did: randomUUID(),
    tipo: 'refresh',
    jti: randomUUID(),
    iat: ahora,
    exp: ahora + 60 * 60,
    iss: EMISOR,
    aud: AUDIENCIA,
    ...sobrescrituras,
  } as JWTPayload;

  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .sign(new TextEncoder().encode(SECRETO_RENOVACION));
};

const renovar = (token: string) =>
  request(crearApp()).post('/api/v1/auth/renovar').set('Authorization', `Bearer ${token}`).send();

const esperarError = (
  respuesta: Awaited<ReturnType<typeof renovar>>,
  codigo: 'token_invalido' | 'token_vencido' | 'sesion_revocada',
): void => {
  const mensajes = {
    token_invalido: 'El token no es válido',
    token_vencido: 'El token ha vencido',
    sesion_revocada: 'La sesión ya no está vigente',
  } as const;
  expect(respuesta.status).toBe(401);
  expect(cuerpoError(respuesta.body as unknown)).toEqual({
    error: { codigo, mensaje: mensajes[codigo], detalles: [] },
  });
};

const limpiarDatosSinteticos = async (): Promise<void> => {
  await Usuario.destroy({ where: { correo: { [Op.like]: `${PREFIJO_CORREO}%@example.com` } } });
};

describe('POST /api/v1/auth/renovar — RF-02', () => {
  const baseDatos = obtenerBaseDatos();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = SECRETO_ACCESO;
    process.env.JWT_REFRESH_SECRET = SECRETO_RENOVACION;
    await baseDatos.authenticate();
    await limpiarDatosSinteticos();
  });

  afterEach(async () => {
    await limpiarDatosSinteticos();
  });

  afterAll(async () => {
    expect(
      await Usuario.count({
        where: { correo: { [Op.like]: `${PREFIJO_CORREO}%@example.com` } },
      }),
    ).toBe(0);
    await baseDatos.close();
  });

  test('P2-01/P2-02: rota el refresh conservando expiración de 30 días y revoca familia al detectar reutilización', async () => {
    const contexto = await crearContextoSesion();
    const hashAntes = contexto.sesion.hashTokenRenovacion;
    const expiraOriginal = contexto.sesion.expiraEn.getTime();

    const primera = await renovar(contexto.tokenRenovacion);
    expect(primera.status).toBe(200);
    const body = cuerpoRenovacion(primera.body as unknown);
    expect(Object.keys(body.datos).sort()).toEqual([
      'accesoExpiraEn',
      'renovacionExpiraEn',
      'tokenAcceso',
      'tokenRenovacion',
    ]);
    expect(body.datos.tokenRenovacion).toBeTruthy();
    expect(body.datos.tokenRenovacion).not.toBe(contexto.tokenRenovacion);
    expect(new Date(body.datos.renovacionExpiraEn ?? '').getTime()).toBe(expiraOriginal);

    const acceso = await jwtVerify(body.datos.tokenAcceso, new TextEncoder().encode(SECRETO_ACCESO), {
      algorithms: ['HS256'],
      issuer: EMISOR,
      audience: AUDIENCIA,
    });
    expect(acceso.payload).toMatchObject({
      sub: contexto.usuario.id,
      rol: 'MERCHANT',
      sid: contexto.sesion.id,
      did: contexto.dispositivo.id,
      tipo: 'access',
    });
    expect(typeof acceso.payload.jti).toBe('string');
    expect((acceso.payload.exp ?? 0) - (acceso.payload.iat ?? 0)).toBe(15 * 60);
    expect(new Date(body.datos.accesoExpiraEn).getTime()).toBe((acceso.payload.exp ?? 0) * 1000);

    await contexto.sesion.reload();
    expect(contexto.sesion.hashTokenAnterior).toBe(hashAntes);
    expect(contexto.sesion.hashTokenRenovacion).toBe(
      createHash('sha256').update(body.datos.tokenRenovacion ?? '').digest('hex'),
    );
    expect(contexto.sesion.rotadoEn).not.toBeNull();

    // Segunda rotación legítima con el nuevo token debe funcionar.
    const segunda = await renovar(body.datos.tokenRenovacion ?? '');
    expect(segunda.status).toBe(200);
    const body2 = cuerpoRenovacion(segunda.body as unknown);
    expect(body2.datos.tokenRenovacion).not.toBe(body.datos.tokenRenovacion);
    expect(new Date(body2.datos.renovacionExpiraEn ?? '').getTime()).toBe(expiraOriginal);

    // Reutilizar el token anterior (body.datos.tokenRenovacion) revoca toda la familia y audita sin secretos.
    const reutilizacion = await renovar(body.datos.tokenRenovacion ?? '');
    expect(reutilizacion.status).toBe(401);
    expect((reutilizacion.body as CuerpoError).error.codigo).toBe('sesion_revocada');

    await contexto.sesion.reload();
    expect(contexto.sesion.revocadaEn).not.toBeNull();
    expect(contexto.sesion.reutilizadoDetectadoEn).not.toBeNull();

    // El último token válido (body2) también queda invalidado al revocar la familia.
    const conUltimo = await renovar(body2.datos.tokenRenovacion ?? '');
    expect(conUltimo.status).toBe(401);

    const eventoAuditoria = await AuditoriaEvento.findOne({
      where: {
        actorId: contexto.usuario.id,
        accion: 'sesion.refresh.reutilizacion',
      },
    });
    expect(eventoAuditoria).not.toBeNull();
    expect(JSON.stringify(eventoAuditoria?.metadatosJson ?? {})).not.toContain(
      body.datos.tokenRenovacion ?? '',
    );
    await AuditoriaEvento.destroy({ where: { actorId: contexto.usuario.id } });
  });

  test.each([undefined, '', 'Bearer', 'bearer token', 'Bearer  token', 'Basic token', 'Bearer token extra'])(
    'RF-02 CA4/RN 5.5.4: rechaza Authorization ausente o malformado (%s)',
    async (authorization) => {
      let solicitud = request(crearApp()).post('/api/v1/auth/renovar');
      if (authorization !== undefined) {
        solicitud = solicitud.set('Authorization', authorization);
      }
      const respuesta = await solicitud.send();

      esperarError(respuesta, 'token_invalido');
    },
  );

  test('RF-02 CA4/RN 5.5.4: rechaza campos arbitrarios y un refresh enviado en el cuerpo sin filtrarlo', async () => {
    const contexto = await crearContextoSesion();
    const valorSensible = `refresh-no-debe-filtrarse-${randomUUID()}`;
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/renovar')
      .set('Authorization', `Bearer ${contexto.tokenRenovacion}`)
      .send({ tokenRenovacion: valorSensible, campoArbitrario: 'no-permitido' });

    expect(respuesta.status).toBe(400);
    expect(cuerpoError(respuesta.body as unknown).error.codigo).toBe('datos_invalidos');
    expect(JSON.stringify(respuesta.body)).not.toContain(valorSensible);
    expect(JSON.stringify(cuerpoError(respuesta.body as unknown).error.detalles)).not.toContain(
      valorSensible,
    );
  });

  test.each([
    { escenario: 'cuerpo ausente', cuerpo: undefined },
    { escenario: 'objeto vacío', cuerpo: {} },
  ])('RF-02 CA4/RN 5.5.4: permite $escenario', async ({ cuerpo }) => {
    const contexto = await crearContextoSesion();
    let solicitud = request(crearApp())
      .post('/api/v1/auth/renovar')
      .set('Authorization', `Bearer ${contexto.tokenRenovacion}`);
    if (cuerpo !== undefined) {
      solicitud = solicitud.send(cuerpo);
    }

    const respuesta = await solicitud;

    expect(respuesta.status).toBe(200);
    expect(Object.keys(cuerpoRenovacion(respuesta.body as unknown).datos).sort()).toEqual([
      'accesoExpiraEn',
      'renovacionExpiraEn',
      'tokenAcceso',
      'tokenRenovacion',
    ]);
  });

  test('RF-02 CA4: limita /auth/renovar a 30 solicitudes cada 15 minutos en la misma instancia', async () => {
    const app = crearApp();
    const respuestas = [];
    for (let numero = 1; numero <= 31; numero += 1) {
      respuestas.push(await request(app).post('/api/v1/auth/renovar').send());
    }

    expect(respuestas.slice(0, 30).map(({ status }) => status)).toEqual(
      Array.from({ length: 30 }, () => 401),
    );
    const exceso = respuestas[30];
    expect(exceso?.status).toBe(429);
    expect(cuerpoError(exceso?.body as unknown)).toEqual({
      error: {
        codigo: 'limite_solicitudes',
        mensaje: 'Demasiadas solicitudes. Intenta nuevamente más tarde',
        detalles: [],
      },
    });
    expect(Number(exceso?.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(exceso?.headers['retry-after'])).toBeLessThanOrEqual(15 * 60);
  });

  test('RF-02 CA4: rechaza un refresh con firma inválida sin filtrar datos', async () => {
    const token = await new SignJWT({ tipo: 'refresh' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('C'.repeat(32)));

    esperarError(await renovar(token), 'token_invalido');
  });

  test('RF-02 CA4: rechaza un refresh JWT vencido', async () => {
    const ahora = Math.floor(Date.now() / 1000);
    const token = await firmarRefresh({ iat: ahora - 120, exp: ahora - 60 });

    esperarError(await renovar(token), 'token_vencido');
  });

  test('RF-02 CA4: rechaza un access usado como refresh', async () => {
    const contexto = await crearContextoSesion();

    esperarError(await renovar(contexto.tokenAcceso), 'token_invalido');
  });

  test.each([
    { escenario: 'issuer', claims: { iss: 'otro-emisor' } },
    { escenario: 'audience', claims: { aud: 'otra-audiencia' } },
    { escenario: 'tipo', claims: { tipo: 'access' } },
    { escenario: 'sub ausente', claims: { sub: undefined } },
    { escenario: 'sid no UUID', claims: { sid: 'sesion-invalida' } },
    { escenario: 'did ausente', claims: { did: undefined } },
    { escenario: 'jti ausente', claims: { jti: undefined } },
    { escenario: 'iat no entero', claims: { iat: 1.5 } },
  ])('RF-02 CA4: rechaza refresh con claim inválido: $escenario', async ({ claims }) => {
    const token = await firmarRefresh(claims);

    esperarError(await renovar(token), 'token_invalido');
  });

  test('RF-02 CA4: rechaza un refresh cuyo hash no coincide con la sesión', async () => {
    const contexto = await crearContextoSesion();
    await contexto.sesion.update({ hashTokenRenovacion: '0'.repeat(64) });

    esperarError(await renovar(contexto.tokenRenovacion), 'sesion_revocada');
  });

  test('RF-02 CA4: rechaza una sesión revocada', async () => {
    const contexto = await crearContextoSesion();
    await contexto.sesion.update({ revocadaEn: new Date() });

    esperarError(await renovar(contexto.tokenRenovacion), 'sesion_revocada');
  });

  test('RF-02 CA4: rechaza una sesión vencida aunque el JWT conserve vigencia', async () => {
    const contexto = await crearContextoSesion();
    await contexto.sesion.update({
      expiraEn: new Date(contexto.sesion.creadoEn.getTime() + 1),
    });

    esperarError(await renovar(contexto.tokenRenovacion), 'token_vencido');
  });

  test('RF-02 CA4: rechaza un dispositivo revocado', async () => {
    const contexto = await crearContextoSesion();
    await contexto.dispositivo.update({ revocadoEn: new Date() });

    esperarError(await renovar(contexto.tokenRenovacion), 'sesion_revocada');
  });

  test('RF-02 CA4/RF-05 CA1: rechaza claims que vinculan usuario y sesión de cuentas distintas', async () => {
    const cuentaA = await crearContextoSesion();
    const cuentaB = await crearContextoSesion();
    const tokenCruzado = await firmarRefresh({
      sub: cuentaA.usuario.id,
      sid: cuentaB.sesion.id,
      did: cuentaB.dispositivo.id,
    });
    await cuentaB.sesion.update({
      hashTokenRenovacion: createHash('sha256').update(tokenCruzado).digest('hex'),
    });

    esperarError(await renovar(tokenCruzado), 'sesion_revocada');
  });

  test('RF-02 CA4/RF-05 CA1: rechaza claims que vinculan sesión y dispositivo inconsistentes', async () => {
    const cuentaA = await crearContextoSesion();
    const cuentaB = await crearContextoSesion();
    const tokenCruzado = await firmarRefresh({
      sub: cuentaA.usuario.id,
      sid: cuentaA.sesion.id,
      did: cuentaB.dispositivo.id,
    });
    await cuentaA.sesion.update({
      hashTokenRenovacion: createHash('sha256').update(tokenCruzado).digest('hex'),
    });

    esperarError(await renovar(tokenCruzado), 'sesion_revocada');
  });

  test('RF-02 CA4/RF-05 CA1: un usuario ausente recibe solo sesión revocada', async () => {
    const token = await firmarRefresh();

    esperarError(await renovar(token), 'sesion_revocada');
  });

  test('RF-02 CA4/RF-05 CA1: un usuario que ya no es MERCHANT recibe solo sesión revocada', async () => {
    const contexto = await crearContextoSesion();
    await contexto.usuario.update({ rol: 'ADMIN' });

    esperarError(await renovar(contexto.tokenRenovacion), 'sesion_revocada');
  });
});
