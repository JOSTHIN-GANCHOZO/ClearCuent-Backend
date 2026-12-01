import { randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import { SignJWT, type JWTPayload } from 'jose';
import { Op } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { Dispositivo, IntentoAutenticacion, Sesion, Usuario } from '../../src/models/index.js';

const PREFIJO_CORREO = 'rf04-reauth-jest-';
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
      accesoExpiraEn: string;
      renovacionExpiraEn: string;
      dispositivoId: string;
    };
  };
}

interface ContextoSesion {
  usuario: Usuario;
  sesion: Sesion;
  dispositivo: Dispositivo;
  tokenAcceso: string;
  tokenRenovacion: string;
  accesoExpiraEn: string;
  renovacionExpiraEn: string;
}

const cuerpoError = (body: unknown): CuerpoError => body as CuerpoError;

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

  const tokens = (respuesta.body as CuerpoLogin).datos.sesion;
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
    accesoExpiraEn: tokens.accesoExpiraEn,
    renovacionExpiraEn: tokens.renovacionExpiraEn,
  };
};

const firmarAccess = async (sobrescrituras: Record<string, unknown> = {}): Promise<string> => {
  const ahora = Math.floor(Date.now() / 1000);
  const payload = {
    sub: randomUUID(),
    rol: 'MERCHANT',
    sid: randomUUID(),
    did: randomUUID(),
    tipo: 'access',
    jti: randomUUID(),
    iat: ahora,
    exp: ahora + 15 * 60,
    iss: EMISOR,
    aud: AUDIENCIA,
    ...sobrescrituras,
  } as JWTPayload;

  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .sign(new TextEncoder().encode(SECRETO_ACCESO));
};

const reautenticar = (token: string, contrasena = CONTRASENA) =>
  request(crearApp())
    .post('/api/v1/auth/reauth-perfil')
    .set('Authorization', `Bearer ${token}`)
    .send({ contrasena });

const esperarError = (
  respuesta: Awaited<ReturnType<typeof reautenticar>>,
  estado: number,
  codigo: string,
  mensaje: string,
): void => {
  expect(respuesta.status).toBe(estado);
  expect(cuerpoError(respuesta.body as unknown)).toEqual({
    error: { codigo, mensaje, detalles: [] },
  });
  expect(respuesta.body).not.toHaveProperty('datos');
};

const limpiarDatosSinteticos = async (): Promise<void> => {
  const patron = `${PREFIJO_CORREO}%@example.com`;
  await IntentoAutenticacion.destroy({ where: { correo: { [Op.like]: patron } } });
  await Usuario.destroy({ where: { correo: { [Op.like]: patron } } });
};

describe('POST /api/v1/auth/reauth-perfil — RF-04 Enmienda A3', () => {
  const baseDatos = obtenerBaseDatos();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = SECRETO_ACCESO;
    process.env.JWT_REFRESH_SECRET = SECRETO_RENOVACION;
    await baseDatos.authenticate();
    await limpiarDatosSinteticos();
  });

  afterEach(async () => {
    process.env.NODE_ENV = 'test';
    await limpiarDatosSinteticos();
  });

  afterAll(async () => {
    expect(
      await Usuario.count({ where: { correo: { [Op.like]: `${PREFIJO_CORREO}%@example.com` } } }),
    ).toBe(0);
    await baseDatos.close();
  });

  test('RF-04 CA1/Enmienda A3: devuelve solo el perfil mínimo y no muta sesión, dispositivo ni tokens', async () => {
    const contexto = await crearContextoSesion();
    const sesionAntes = {
      usuarioId: contexto.sesion.usuarioId,
      dispositivoId: contexto.sesion.dispositivoId,
      hashTokenRenovacion: contexto.sesion.hashTokenRenovacion,
      expiraEn: contexto.sesion.expiraEn.getTime(),
      revocadaEn: contexto.sesion.revocadaEn,
      actualizadoEn: contexto.sesion.actualizadoEn.getTime(),
    };
    const dispositivoAntes = {
      usuarioId: contexto.dispositivo.usuarioId,
      tokenExpo: contexto.dispositivo.tokenExpo,
      revocadoEn: contexto.dispositivo.revocadoEn,
      actualizadoEn: contexto.dispositivo.actualizadoEn.getTime(),
    };

    const primera = await reautenticar(contexto.tokenAcceso);
    const segunda = await reautenticar(contexto.tokenAcceso);

    expect(primera.status).toBe(200);
    expect(segunda.status).toBe(200);
    const perfilEsperado = {
      datos: {
        usuario: {
          id: contexto.usuario.id,
          nombre: contexto.usuario.nombre,
          negocio: contexto.usuario.negocio,
          correo: contexto.usuario.correo,
          rol: 'MERCHANT',
          zonaHoraria: contexto.usuario.zonaHoraria,
        },
      },
    };
    expect(primera.body).toEqual(perfilEsperado);
    expect(segunda.body).toEqual(perfilEsperado);
    expect(JSON.stringify(primera.body)).not.toContain('token');
    expect(primera.body).not.toHaveProperty('datos.usuario.hashContrasena');

    await contexto.sesion.reload();
    await contexto.dispositivo.reload();
    expect({
      usuarioId: contexto.sesion.usuarioId,
      dispositivoId: contexto.sesion.dispositivoId,
      hashTokenRenovacion: contexto.sesion.hashTokenRenovacion,
      expiraEn: contexto.sesion.expiraEn.getTime(),
      revocadaEn: contexto.sesion.revocadaEn,
      actualizadoEn: contexto.sesion.actualizadoEn.getTime(),
    }).toEqual(sesionAntes);
    expect({
      usuarioId: contexto.dispositivo.usuarioId,
      tokenExpo: contexto.dispositivo.tokenExpo,
      revocadoEn: contexto.dispositivo.revocadoEn,
      actualizadoEn: contexto.dispositivo.actualizadoEn.getTime(),
    }).toEqual(dispositivoAntes);
    expect(contexto.accesoExpiraEn).toBeDefined();
    expect(contexto.renovacionExpiraEn).toBeDefined();
    expect(contexto.tokenRenovacion).toBeDefined();
  });

  test.each([
    { escenario: 'cuerpo vacío', cuerpo: {} },
    { escenario: 'contraseña demasiado corta', cuerpo: { contrasena: 'Corta1!' } },
    {
      escenario: 'identidad completa inyectada',
      cuerpo: {
        contrasena: CONTRASENA,
        usuarioId: randomUUID(),
        sid: randomUUID(),
        dispositivoId: randomUUID(),
        correo: correoSintetico(),
        rol: 'ADMIN',
      },
    },
  ])('RF-04 CA1/Enmienda A3: exige cuerpo estricto — $escenario', async ({ cuerpo }) => {
    const contexto = await crearContextoSesion();
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/reauth-perfil')
      .set('Authorization', `Bearer ${contexto.tokenAcceso}`)
      .send(cuerpo);

    expect(respuesta.status).toBe(400);
    expect(cuerpoError(respuesta.body as unknown).error.codigo).toBe('datos_invalidos');
    expect(JSON.stringify(respuesta.body)).not.toContain(CONTRASENA);
    expect(await IntentoAutenticacion.findOne({ where: { correo: contexto.usuario.correo } })).toBeNull();
  });

  test('RF-04 CA1/RF-05 CA1: la identidad del cuerpo no permite seleccionar otra cuenta', async () => {
    const cuentaAutenticada = await crearContextoSesion();
    const cuentaAjena = await crearContextoSesion();
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/reauth-perfil')
      .set('Authorization', `Bearer ${cuentaAutenticada.tokenAcceso}`)
      .send({ contrasena: CONTRASENA, usuarioId: cuentaAjena.usuario.id });

    expect(respuesta.status).toBe(400);
    expect(cuerpoError(respuesta.body as unknown).error.codigo).toBe('datos_invalidos');
    expect(respuesta.text).not.toContain(cuentaAjena.usuario.correo);
    expect(respuesta.text).not.toContain(cuentaAjena.usuario.nombre);
    expect(respuesta.text).not.toContain(cuentaAjena.usuario.negocio);
  });

  test('RF-04 CA1/RF-02 CA3: cada contraseña inválida incrementa y el quinto fallo bloquea 15 minutos', async () => {
    const contexto = await crearContextoSesion();
    const app = crearApp();
    const estados: number[] = [];

    for (let numero = 1; numero <= 5; numero += 1) {
      const respuesta = await request(app)
        .post('/api/v1/auth/reauth-perfil')
        .set('Authorization', `Bearer ${contexto.tokenAcceso}`)
        .send({ contrasena: 'ClaveErronea1!' });
      estados.push(respuesta.status);
      if (numero < 5) {
        esperarError(respuesta, 401, 'credenciales_invalidas', 'Correo o contraseña incorrectos');
        expect(
          (await IntentoAutenticacion.findOne({ where: { correo: contexto.usuario.correo } }))
            ?.intentosFallidos,
        ).toBe(numero);
      } else {
        esperarError(
          respuesta,
          429,
          'acceso_bloqueado',
          'Acceso bloqueado temporalmente. Intenta nuevamente más tarde',
        );
        expect(Number(respuesta.headers['retry-after'])).toBe(15 * 60);
      }
    }

    expect(estados).toEqual([401, 401, 401, 401, 429]);
    const intento = await IntentoAutenticacion.findOne({ where: { correo: contexto.usuario.correo } });
    expect(intento?.intentosFallidos).toBe(5);
    expect(intento?.bloqueadoHasta).not.toBeNull();
    expect((intento?.bloqueadoHasta?.getTime() ?? 0) - (intento?.ultimoIntentoEn.getTime() ?? 0)).toBe(
      15 * 60 * 1000,
    );

    const duranteBloqueo = await request(app)
      .post('/api/v1/auth/reauth-perfil')
      .set('Authorization', `Bearer ${contexto.tokenAcceso}`)
      .send({ contrasena: CONTRASENA });
    esperarError(
      duranteBloqueo,
      429,
      'acceso_bloqueado',
      'Acceso bloqueado temporalmente. Intenta nuevamente más tarde',
    );
  });

  test('RF-04 CA1/RF-02 CA3: una reautenticación correcta limpia los intentos fallidos', async () => {
    const contexto = await crearContextoSesion();
    const fallo = await reautenticar(contexto.tokenAcceso, 'ClaveErronea1!');
    expect(fallo.status).toBe(401);
    expect(
      (await IntentoAutenticacion.findOne({ where: { correo: contexto.usuario.correo } }))
        ?.intentosFallidos,
    ).toBe(1);

    const exito = await reautenticar(contexto.tokenAcceso);

    expect(exito.status).toBe(200);
    expect(await IntentoAutenticacion.findOne({ where: { correo: contexto.usuario.correo } })).toBeNull();
  });

  test('RF-04 CA1/RF-02 CA3: login y A3 comparten contador y bloquean juntos al quinto fallo', async () => {
    const contexto = await crearContextoSesion();
    const app = crearApp();
    const dispositivoId = randomUUID();
    const estados: number[] = [];

    for (let numero = 1; numero <= 2; numero += 1) {
      const respuesta = await request(app).post('/api/v1/auth/login').send({
        correo: contexto.usuario.correo,
        contrasena: 'ClaveErronea1!',
        dispositivoId,
        tokenExpo: null,
      });
      estados.push(respuesta.status);
      esperarError(respuesta, 401, 'credenciales_invalidas', 'Correo o contraseña incorrectos');
    }

    for (let numero = 3; numero <= 5; numero += 1) {
      const respuesta = await request(app)
        .post('/api/v1/auth/reauth-perfil')
        .set('Authorization', `Bearer ${contexto.tokenAcceso}`)
        .send({ contrasena: 'ClaveErronea1!' });
      estados.push(respuesta.status);
      if (numero < 5) {
        esperarError(respuesta, 401, 'credenciales_invalidas', 'Correo o contraseña incorrectos');
      } else {
        esperarError(
          respuesta,
          429,
          'acceso_bloqueado',
          'Acceso bloqueado temporalmente. Intenta nuevamente más tarde',
        );
        expect(Number(respuesta.headers['retry-after'])).toBe(15 * 60);
      }
    }

    expect(estados).toEqual([401, 401, 401, 401, 429]);
    const intento = await IntentoAutenticacion.findOne({ where: { correo: contexto.usuario.correo } });
    expect(intento?.intentosFallidos).toBe(5);
    expect(intento?.bloqueadoHasta).not.toBeNull();

    const accesoCorrectoDuranteBloqueo = await request(app)
      .post('/api/v1/auth/reauth-perfil')
      .set('Authorization', `Bearer ${contexto.tokenAcceso}`)
      .send({ contrasena: CONTRASENA });
    esperarError(
      accesoCorrectoDuranteBloqueo,
      429,
      'acceso_bloqueado',
      'Acceso bloqueado temporalmente. Intenta nuevamente más tarde',
    );
  });

  test('RF-04 CA1/RF-02 CA3: cinco fallos A3 concurrentes conservan contador atómico y un único bloqueo', async () => {
    const contexto = await crearContextoSesion();
    const app = crearApp();

    const respuestas = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/v1/auth/reauth-perfil')
          .set('Authorization', `Bearer ${contexto.tokenAcceso}`)
          .send({ contrasena: 'ClaveErronea1!' }),
      ),
    );

    expect(respuestas.map(({ status }) => status).sort()).toEqual([401, 401, 401, 401, 429]);
    const bloqueada = respuestas.find(({ status }) => status === 429);
    expect(cuerpoError(bloqueada?.body as unknown)).toEqual({
      error: {
        codigo: 'acceso_bloqueado',
        mensaje: 'Acceso bloqueado temporalmente. Intenta nuevamente más tarde',
        detalles: [],
      },
    });
    expect(Number(bloqueada?.headers['retry-after'])).toBe(15 * 60);

    const intento = await IntentoAutenticacion.findOne({ where: { correo: contexto.usuario.correo } });
    expect(intento?.intentosFallidos).toBe(5);
    expect(intento?.bloqueadoHasta).not.toBeNull();
    expect((intento?.bloqueadoHasta?.getTime() ?? 0) - (intento?.ultimoIntentoEn.getTime() ?? 0)).toBe(
      15 * 60 * 1000,
    );
  });

  test.each([
    { escenario: 'ausente', authorization: undefined },
    { escenario: 'malformado', authorization: 'Basic token' },
    { escenario: 'firma inválida', authorization: 'Bearer token-invalido' },
  ])(
    'RF-04 CA1/Enmienda A3: rechaza access $escenario con error genérico',
    async ({ authorization }) => {
      let solicitud = request(crearApp()).post('/api/v1/auth/reauth-perfil');
      if (authorization !== undefined) {
        solicitud = solicitud.set('Authorization', authorization);
      }
      const respuesta = await solicitud.send({ contrasena: CONTRASENA });

      esperarError(respuesta, 401, 'token_invalido', 'El token no es válido');
    },
  );

  test('RF-04 CA1/Enmienda A3: rechaza access vencido sin consultar identidad del cuerpo', async () => {
    const ahora = Math.floor(Date.now() / 1000);
    const token = await firmarAccess({ iat: ahora - 120, exp: ahora - 60 });

    esperarError(await reautenticar(token), 401, 'token_vencido', 'El token ha vencido');
  });

  test.each([
    { escenario: 'tipo alterado', claims: { tipo: 'refresh' } },
    { escenario: 'issuer ausente', claims: { iss: undefined } },
    { escenario: 'audience alterado', claims: { aud: 'otra-audiencia' } },
    { escenario: 'sid ausente', claims: { sid: undefined } },
    { escenario: 'did malformado', claims: { did: 'dispositivo-no-uuid' } },
    { escenario: 'claim extra', claims: { scope: 'perfil:leer' } },
  ])(
    'RF-04 CA1/Enmienda A3: rechaza access firmado con esquema estricto inválido — $escenario',
    async ({ claims }) => {
      const token = await firmarAccess(claims);

      const respuesta = await reautenticar(token);

      esperarError(respuesta, 401, 'token_invalido', 'El token no es válido');
    },
  );

  test('RF-04 CA1/RNF-17: rechaza un access ADMIN antes de consultar el perfil', async () => {
    const admin = await crearUsuario('ADMIN');
    const token = await firmarAccess({ sub: admin.id, rol: 'ADMIN' });
    const respuesta = await reautenticar(token);

    esperarError(
      respuesta,
      403,
      'acceso_denegado',
      'No tienes permiso para realizar esta acción',
    );
    expect(respuesta.text).not.toContain(admin.correo);
  });

  test.each([
    {
      escenario: 'sesión revocada',
      invalidar: async (contexto: ContextoSesion) =>
        contexto.sesion.update({ revocadaEn: new Date() }),
    },
    {
      escenario: 'sesión vencida',
      invalidar: async (contexto: ContextoSesion) =>
        contexto.sesion.update({
          expiraEn: new Date(contexto.sesion.creadoEn.getTime() + 1),
        }),
    },
    {
      escenario: 'dispositivo revocado',
      invalidar: async (contexto: ContextoSesion) =>
        contexto.dispositivo.update({ revocadoEn: new Date() }),
    },
  ])(
    'RF-04 CA1/Enmienda A3: rechaza $escenario con el mismo error genérico',
    async ({ invalidar }) => {
      const contexto = await crearContextoSesion();
      await invalidar(contexto);

      const respuesta = await reautenticar(contexto.tokenAcceso);

      esperarError(respuesta, 401, 'sesion_revocada', 'La sesión ya no está vigente');
      expect(respuesta.text).not.toContain(contexto.usuario.correo);
      expect(respuesta.text).not.toContain(contexto.usuario.id);
      expect(respuesta.text).not.toContain(contexto.sesion.id);
      expect(respuesta.text).not.toContain(contexto.dispositivo.id);
    },
  );

  test('RF-04 CA1/RF-05 CA1: claims cruzados no acceden a otra cuenta y devuelven error genérico', async () => {
    const cuentaA = await crearContextoSesion();
    const cuentaB = await crearContextoSesion();
    const tokenCruzado = await firmarAccess({
      sub: cuentaA.usuario.id,
      sid: cuentaB.sesion.id,
      did: cuentaB.dispositivo.id,
    });

    const respuesta = await reautenticar(tokenCruzado);

    esperarError(respuesta, 401, 'sesion_revocada', 'La sesión ya no está vigente');
    for (const valorSensible of [
      cuentaA.usuario.correo,
      cuentaA.usuario.nombre,
      cuentaA.usuario.negocio,
      cuentaB.usuario.correo,
      cuentaB.usuario.nombre,
      cuentaB.usuario.negocio,
      cuentaA.usuario.id,
      cuentaB.sesion.id,
      cuentaB.dispositivo.id,
    ]) {
      expect(respuesta.text).not.toContain(valorSensible);
    }
  });

  test('RF-04 CA1/Enmienda A3: aplica límite de 10 solicitudes cada 15 minutos', async () => {
    const app = crearApp();
    const respuestas = [];
    for (let numero = 1; numero <= 11; numero += 1) {
      respuestas.push(
        await request(app)
          .post('/api/v1/auth/reauth-perfil')
          .send({ contrasena: CONTRASENA }),
      );
    }

    expect(respuestas.slice(0, 10).map(({ status }) => status)).toEqual(
      Array.from({ length: 10 }, () => 401),
    );
    const exceso = respuestas[10];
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
});
