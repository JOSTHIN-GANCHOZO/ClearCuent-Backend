import { createHash, randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import argon2 from 'argon2';
import { jwtVerify } from 'jose';
import { Op, UniqueConstraintError } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { Dispositivo, IntentoAutenticacion, Sesion, Usuario } from '../../src/models/index.js';

const PREFIJO_CORREO = 'rf02-jest-';
const CONTRASENA = 'ClaveValida1!';
const SECRETO_ACCESO = 'A'.repeat(32);
const SECRETO_RENOVACION = 'B'.repeat(32);

interface CuerpoError {
  error: {
    codigo: string;
    mensaje: string;
    detalles: Array<{ campo?: string; codigo?: string; mensaje?: string }>;
  };
}

interface CuerpoLogin {
  datos: {
    usuario: {
      id: string;
      nombre: string;
      negocio: string;
      correo: string;
      rol: string;
      zonaHoraria: string;
      hashContrasena?: string;
    };
    sesion: {
      tokenAcceso: string;
      tokenRenovacion: string;
      accesoExpiraEn: string;
      renovacionExpiraEn: string;
      dispositivoId: string;
    };
  };
}

const cuerpoError = (body: unknown): CuerpoError => body as CuerpoError;
const cuerpoLogin = (body: unknown): CuerpoLogin => body as CuerpoLogin;

const correoSintetico = (): string => `${PREFIJO_CORREO}${randomUUID()}@example.com`;

const crearUsuario = async (
  opciones: { correo?: string; rol?: 'MERCHANT' | 'ADMIN' } = {},
): Promise<Usuario> => {
  const aceptadoEn = new Date();
  return Usuario.create({
    id: randomUUID(),
    nombre: 'Usuario Sintetico',
    negocio: 'Negocio Sintetico',
    correo: opciones.correo ?? correoSintetico(),
    hashContrasena: await argon2.hash(CONTRASENA, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    }),
    rol: opciones.rol ?? 'MERCHANT',
    zonaHoraria: 'America/Guayaquil',
    politicaAceptadaEn: aceptadoEn,
    terminosAceptadosEn: aceptadoEn,
    mayoriaEdadDeclaradaEn: aceptadoEn,
  });
};

const limpiarDatosSinteticos = async (): Promise<void> => {
  const patron = `${PREFIJO_CORREO}%@example.com`;
  await IntentoAutenticacion.destroy({ where: { correo: { [Op.like]: patron } } });
  await Usuario.destroy({ where: { correo: { [Op.like]: patron } } });
};

describe('POST /api/v1/auth/login — RF-02', () => {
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
    const patron = `${PREFIJO_CORREO}%@example.com`;
    expect(await Usuario.count({ where: { correo: { [Op.like]: patron } } })).toBe(0);
    expect(await IntentoAutenticacion.count({ where: { correo: { [Op.like]: patron } } })).toBe(0);
    await baseDatos.close();
  });

  test('RF-02 soporte backend CA1/CA4: autentica al MERCHANT y emite tokens con claims y vigencias aprobadas', async () => {
    const usuario = await crearUsuario();
    const dispositivoId = randomUUID();
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/login')
      .send({
        correo: `  ${usuario.correo.toUpperCase()}  `,
        contrasena: CONTRASENA,
        dispositivoId,
        tokenExpo: null,
      });

    expect(respuesta.status).toBe(200);
    const body = cuerpoLogin(respuesta.body as unknown);
    expect(body.datos.usuario).toEqual({
      id: usuario.id,
      nombre: usuario.nombre,
      negocio: usuario.negocio,
      correo: usuario.correo,
      rol: 'MERCHANT',
      zonaHoraria: usuario.zonaHoraria,
    });
    expect(body.datos.usuario.hashContrasena).toBeUndefined();
    expect(body.datos.sesion.dispositivoId).toBe(dispositivoId);

    const acceso = await jwtVerify(
      body.datos.sesion.tokenAcceso,
      new TextEncoder().encode(SECRETO_ACCESO),
      {
        algorithms: ['HS256'],
        issuer: 'clearcuent-api',
        audience: 'clearcuent-mobile',
      },
    );
    const renovacion = await jwtVerify(
      body.datos.sesion.tokenRenovacion,
      new TextEncoder().encode(SECRETO_RENOVACION),
      {
        algorithms: ['HS256'],
        issuer: 'clearcuent-api',
        audience: 'clearcuent-mobile',
      },
    );

    expect(acceso.payload).toMatchObject({
      sub: usuario.id,
      rol: 'MERCHANT',
      did: dispositivoId,
      tipo: 'access',
    });
    expect(renovacion.payload).toMatchObject({
      sub: usuario.id,
      did: dispositivoId,
      tipo: 'refresh',
    });
    expect(renovacion.payload.rol).toBeUndefined();
    expect(acceso.payload.sid).toBe(renovacion.payload.sid);
    expect(typeof acceso.payload.jti).toBe('string');
    expect(typeof renovacion.payload.jti).toBe('string');
    expect((acceso.payload.exp ?? 0) - (acceso.payload.iat ?? 0)).toBe(15 * 60);
    expect((renovacion.payload.exp ?? 0) - (renovacion.payload.iat ?? 0)).toBe(30 * 24 * 60 * 60);
    expect(new Date(body.datos.sesion.accesoExpiraEn).getTime()).toBe(
      (acceso.payload.exp ?? 0) * 1000,
    );
    expect(new Date(body.datos.sesion.renovacionExpiraEn).getTime()).toBe(
      (renovacion.payload.exp ?? 0) * 1000,
    );

    const sesion = await Sesion.findOne({ where: { usuarioId: usuario.id, revocadaEn: null } });
    expect(sesion).not.toBeNull();
    expect(sesion?.hashTokenRenovacion).toBe(
      createHash('sha256').update(body.datos.sesion.tokenRenovacion).digest('hex'),
    );
    expect(sesion?.hashTokenRenovacion).not.toBe(body.datos.sesion.tokenRenovacion);
  });

  test('RF-02 CA2/RN 5.5.3: correo existente e inexistente reciben el mismo error genérico', async () => {
    const usuario = await crearUsuario();
    const app = crearApp();
    const entrada = { contrasena: 'ClaveErronea1!', dispositivoId: randomUUID(), tokenExpo: null };

    const existente = await request(app)
      .post('/api/v1/auth/login')
      .send({ correo: usuario.correo, ...entrada });
    const inexistente = await request(app)
      .post('/api/v1/auth/login')
      .send({ correo: correoSintetico(), ...entrada });

    expect(existente.status).toBe(401);
    expect(inexistente.status).toBe(401);
    expect(cuerpoError(existente.body as unknown)).toEqual(
      cuerpoError(inexistente.body as unknown),
    );
    expect(cuerpoError(existente.body as unknown).error).toEqual({
      codigo: 'credenciales_invalidas',
      mensaje: 'Correo o contraseña incorrectos',
      detalles: [],
    });
  });

  test('RF-02 CA3: el quinto fallo bloquea 15 minutos y devuelve Retry-After', async () => {
    const correo = correoSintetico();
    const app = crearApp();
    const estados: number[] = [];

    for (let numero = 1; numero <= 5; numero += 1) {
      const respuesta = await request(app).post('/api/v1/auth/login').send({
        correo,
        contrasena: 'ClaveErronea1!',
        dispositivoId: randomUUID(),
        tokenExpo: null,
      });
      estados.push(respuesta.status);
      if (numero === 5) {
        expect(cuerpoError(respuesta.body as unknown).error.codigo).toBe('acceso_bloqueado');
        expect(Number(respuesta.headers['retry-after'])).toBe(15 * 60);
      }
    }

    expect(estados).toEqual([401, 401, 401, 401, 429]);
    const intento = await IntentoAutenticacion.findOne({ where: { correo } });
    expect(intento?.intentosFallidos).toBe(5);
    expect(intento?.bloqueadoHasta).not.toBeNull();
    const duracion =
      (intento?.bloqueadoHasta?.getTime() ?? 0) - (intento?.ultimoIntentoEn.getTime() ?? 0);
    expect(duracion).toBe(15 * 60 * 1000);

    const duranteBloqueo = await request(app).post('/api/v1/auth/login').send({
      correo,
      contrasena: CONTRASENA,
      dispositivoId: randomUUID(),
      tokenExpo: null,
    });
    expect(duranteBloqueo.status).toBe(429);
    expect(cuerpoError(duranteBloqueo.body as unknown).error.codigo).toBe('acceso_bloqueado');
  });

  test('RF-02 CA3: al vencer el bloqueo, el siguiente fallo vuelve a contar como uno', async () => {
    const correo = correoSintetico();
    await IntentoAutenticacion.create({
      id: randomUUID(),
      correo,
      intentosFallidos: 5,
      bloqueadoHasta: new Date(Date.now() - 1_000),
      ultimoIntentoEn: new Date(Date.now() - 16 * 60 * 1000),
    });

    const respuesta = await request(crearApp()).post('/api/v1/auth/login').send({
      correo,
      contrasena: 'ClaveErronea1!',
      dispositivoId: randomUUID(),
      tokenExpo: null,
    });

    expect(respuesta.status).toBe(401);
    const intento = await IntentoAutenticacion.findOne({ where: { correo } });
    expect(intento?.intentosFallidos).toBe(1);
    expect(intento?.bloqueadoHasta).toBeNull();
  });

  test.each([
    { escenario: 'correo existente', crearCuenta: true },
    { escenario: 'correo inexistente', crearCuenta: false },
  ])(
    'RF-02 CA3: cinco fallos concurrentes para $escenario conservan el contador y un único bloqueo',
    async ({ crearCuenta }) => {
      const usuario = crearCuenta ? await crearUsuario() : null;
      const correo = usuario?.correo ?? correoSintetico();
      const app = crearApp();

      const respuestas = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(app).post('/api/v1/auth/login').send({
            correo,
            contrasena: 'ClaveErronea1!',
            dispositivoId: randomUUID(),
            tokenExpo: null,
          }),
        ),
      );

      expect(respuestas.map(({ status }) => status).sort()).toEqual([401, 401, 401, 401, 429]);
      const bloqueada = respuestas.find(({ status }) => status === 429);
      expect(cuerpoError(bloqueada?.body as unknown).error.codigo).toBe('acceso_bloqueado');
      expect(Number(bloqueada?.headers['retry-after'])).toBe(15 * 60);

      const intento = await IntentoAutenticacion.findOne({ where: { correo } });
      expect(intento?.intentosFallidos).toBe(5);
      expect(intento?.bloqueadoHasta).not.toBeNull();
      expect(
        (intento?.bloqueadoHasta?.getTime() ?? 0) - (intento?.ultimoIntentoEn.getTime() ?? 0),
      ).toBe(15 * 60 * 1000);
    },
  );

  test('RF-02 CA3: un login correcto elimina los intentos fallidos del correo', async () => {
    const usuario = await crearUsuario();
    const app = crearApp();
    const entrada = {
      correo: usuario.correo,
      dispositivoId: randomUUID(),
      tokenExpo: null,
    };

    const fallo = await request(app)
      .post('/api/v1/auth/login')
      .send({ ...entrada, contrasena: 'ClaveErronea1!' });
    expect(fallo.status).toBe(401);
    expect(
      (await IntentoAutenticacion.findOne({ where: { correo: usuario.correo } }))?.intentosFallidos,
    ).toBe(1);

    const correcto = await request(app)
      .post('/api/v1/auth/login')
      .send({ ...entrada, contrasena: CONTRASENA });
    expect(correcto.status).toBe(200);
    expect(await IntentoAutenticacion.findOne({ where: { correo: usuario.correo } })).toBeNull();
  });

  test('RF-02/RF-07: otro dispositivo exige confirmación y revoca sesión, dispositivo y push anteriores', async () => {
    const usuario = await crearUsuario();
    const app = crearApp();
    const anteriorId = randomUUID();
    const nuevoId = randomUUID();
    const tokenAnterior = `ExponentPushToken[${randomUUID()}]`;
    const tokenNuevo = `ExponentPushToken[${randomUUID()}]`;

    const inicial = await request(app).post('/api/v1/auth/login').send({
      correo: usuario.correo,
      contrasena: CONTRASENA,
      dispositivoId: anteriorId,
      tokenExpo: tokenAnterior,
    });
    const sesionAnteriorId = cuerpoLogin(inicial.body as unknown).datos.sesion;
    const conflicto = await request(app).post('/api/v1/auth/login').send({
      correo: usuario.correo,
      contrasena: CONTRASENA,
      dispositivoId: nuevoId,
      tokenExpo: tokenNuevo,
    });

    expect(conflicto.status).toBe(409);
    expect(cuerpoError(conflicto.body as unknown).error.codigo).toBe('otra_sesion_activa');
    expect(conflicto.text).not.toContain(anteriorId);

    const confirmado = await request(app).post('/api/v1/auth/login').send({
      correo: usuario.correo,
      contrasena: CONTRASENA,
      dispositivoId: nuevoId,
      tokenExpo: tokenNuevo,
      confirmar_cambio_dispositivo: true,
    });
    expect(confirmado.status).toBe(200);
    expect(await Dispositivo.count({ where: { usuarioId: usuario.id, revocadoEn: null } })).toBe(1);
    expect(await Sesion.count({ where: { usuarioId: usuario.id, revocadaEn: null } })).toBe(1);

    const anterior = await Dispositivo.findByPk(anteriorId);
    const nuevo = await Dispositivo.findByPk(nuevoId);
    expect(anterior?.revocadoEn).not.toBeNull();
    expect(anterior?.tokenExpo).toBeNull();
    expect(nuevo?.revocadoEn).toBeNull();
    expect(nuevo?.tokenExpo).toBe(tokenNuevo);
    expect(sesionAnteriorId.tokenAcceso).not.toBe(
      cuerpoLogin(confirmado.body as unknown).datos.sesion.tokenAcceso,
    );
  });

  test('RF-02: el mismo dispositivo reemplaza la sesión y conserva una sola activa', async () => {
    const usuario = await crearUsuario();
    const app = crearApp();
    const dispositivoId = randomUUID();
    const entrada = {
      correo: usuario.correo,
      contrasena: CONTRASENA,
      dispositivoId,
      tokenExpo: null,
    };

    const primera = await request(app).post('/api/v1/auth/login').send(entrada);
    const primeraSesionId = (
      await jwtVerify(
        cuerpoLogin(primera.body as unknown).datos.sesion.tokenAcceso,
        new TextEncoder().encode(SECRETO_ACCESO),
      )
    ).payload.sid as string;
    const segunda = await request(app).post('/api/v1/auth/login').send(entrada);

    expect(segunda.status).toBe(200);
    expect(await Sesion.count({ where: { usuarioId: usuario.id, revocadaEn: null } })).toBe(1);
    expect((await Sesion.findByPk(primeraSesionId))?.revocadaEn).not.toBeNull();
  });

  test('RF-02: dos logins concurrentes del mismo dispositivo dejan una sola sesión activa', async () => {
    const usuario = await crearUsuario();
    const app = crearApp();
    const entrada = {
      correo: usuario.correo,
      contrasena: CONTRASENA,
      dispositivoId: randomUUID(),
      tokenExpo: null,
    };

    const [primera, segunda] = await Promise.all([
      request(app).post('/api/v1/auth/login').send(entrada),
      request(app).post('/api/v1/auth/login').send(entrada),
    ]);

    expect([primera.status, segunda.status]).toEqual([200, 200]);
    expect(await Sesion.count({ where: { usuarioId: usuario.id, revocadaEn: null } })).toBe(1);
    expect(await Dispositivo.count({ where: { usuarioId: usuario.id, revocadoEn: null } })).toBe(1);
  });

  test('RF-02 CA2: una colisión concurrente de PK responde 409 sin filtrar datos', async () => {
    const usuario = await crearUsuario();
    const dispositivoId = randomUUID();
    const original = Object.assign(new Error('colision sintetica'), {
      constraint: 'dispositivos_pkey',
      sql: 'INSERT sintetico',
    });
    const colision = new UniqueConstraintError({
      errors: [],
      message: 'colision sintetica',
      parent: original,
    });
    const crearDispositivo = jest.spyOn(Dispositivo, 'create').mockRejectedValueOnce(colision);

    try {
      const respuesta = await request(crearApp()).post('/api/v1/auth/login').send({
        correo: usuario.correo,
        contrasena: CONTRASENA,
        dispositivoId,
        tokenExpo: null,
      });

      expect(respuesta.status).toBe(409);
      expect(cuerpoError(respuesta.body as unknown).error).toEqual({
        codigo: 'dispositivo_en_uso',
        mensaje: 'El dispositivo ya está asociado a otra cuenta',
        detalles: [],
      });
      expect(respuesta.body).not.toHaveProperty('datos');
      expect(respuesta.text).not.toContain(usuario.correo);
      expect(respuesta.text).not.toContain(usuario.nombre);
      expect(respuesta.text).not.toContain(usuario.negocio);
      expect(respuesta.text).not.toContain(dispositivoId);
      expect(await Sesion.count({ where: { usuarioId: usuario.id } })).toBe(0);
      expect(await Dispositivo.count({ where: { usuarioId: usuario.id } })).toBe(0);
    } finally {
      crearDispositivo.mockRestore();
    }
  });

  test('RF-02/RNF-17: una cuenta ADMIN recibe el mismo error genérico del login móvil', async () => {
    const admin = await crearUsuario({ rol: 'ADMIN' });
    const respuesta = await request(crearApp()).post('/api/v1/auth/login').send({
      correo: admin.correo,
      contrasena: CONTRASENA,
      dispositivoId: randomUUID(),
      tokenExpo: null,
    });

    expect(respuesta.status).toBe(401);
    expect(cuerpoError(respuesta.body as unknown).error).toEqual({
      codigo: 'credenciales_invalidas',
      mensaje: 'Correo o contraseña incorrectos',
      detalles: [],
    });
    expect(await Sesion.count({ where: { usuarioId: admin.id } })).toBe(0);
    expect(await Dispositivo.count({ where: { usuarioId: admin.id } })).toBe(0);
  });

  test('RF-02/RNF-03: rechaza campos desconocidos sin devolver valores sensibles', async () => {
    const contrasena = 'NoDebeAparecer1!';
    const respuesta = await request(crearApp()).post('/api/v1/auth/login').send({
      correo: correoSintetico(),
      contrasena,
      dispositivoId: randomUUID(),
      tokenExpo: null,
      rol: 'ADMIN',
    });

    expect(respuesta.status).toBe(400);
    const body = cuerpoError(respuesta.body as unknown);
    expect(body.error.codigo).toBe('datos_invalidos');
    expect(JSON.stringify(body)).not.toContain(contrasena);
  });

  test('RF-02/RNF-03: JSON malformado responde con error estructurado 400', async () => {
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{');

    expect(respuesta.status).toBe(400);
    expect(cuerpoError(respuesta.body as unknown).error.codigo).toBe('datos_invalidos');
  });

  test('RF-02/RNF-05: la undécima solicitud de login por IP recibe 429 y Retry-After', async () => {
    const app = crearApp();
    let ultimaRespuesta: Awaited<ReturnType<ReturnType<typeof request>['post']>> | undefined;

    for (let numero = 1; numero <= 11; numero += 1) {
      ultimaRespuesta = await request(app).post('/api/v1/auth/login').send({ campo: numero });
    }

    expect(ultimaRespuesta?.status).toBe(429);
    expect(cuerpoError(ultimaRespuesta?.body as unknown).error.codigo).toBe('limite_solicitudes');
    expect(Number(ultimaRespuesta?.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('RN 5.5.2/RNF-02: producción rechaza HTTP, acepta proxy HTTPS y aplica Helmet', async () => {
    process.env.NODE_ENV = 'production';
    const app = crearApp();
    const porHttp = await request(app).post('/api/v1/auth/login').send({});
    const porProxyHttps = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({});

    expect(porHttp.status).toBe(400);
    expect(cuerpoError(porHttp.body as unknown).error.mensaje).toBe(
      'Se requiere una conexión HTTPS',
    );
    expect(porProxyHttps.status).toBe(400);
    expect(porProxyHttps.headers['content-security-policy']).toBeDefined();
  });

  test('RF-02 contrato auth: un fallo al crear el nuevo dispositivo revierte la revocación anterior', async () => {
    const usuario = await crearUsuario();
    const otroUsuario = await crearUsuario();
    const app = crearApp();
    const dispositivoAnteriorId = randomUUID();
    const tokenEnConflicto = `ExponentPushToken[${randomUUID()}]`;
    await request(app).post('/api/v1/auth/login').send({
      correo: usuario.correo,
      contrasena: CONTRASENA,
      dispositivoId: dispositivoAnteriorId,
      tokenExpo: null,
    });
    await Dispositivo.create({
      id: randomUUID(),
      usuarioId: otroUsuario.id,
      tokenExpo: tokenEnConflicto,
      revocadoEn: null,
    });
    const errorTecnico = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const respuesta = await request(app).post('/api/v1/auth/login').send({
      correo: usuario.correo,
      contrasena: CONTRASENA,
      dispositivoId: randomUUID(),
      tokenExpo: tokenEnConflicto,
      confirmar_cambio_dispositivo: true,
    });

    expect(respuesta.status).toBe(500);
    expect(await Dispositivo.count({ where: { usuarioId: usuario.id, revocadoEn: null } })).toBe(1);
    expect(await Sesion.count({ where: { usuarioId: usuario.id, revocadaEn: null } })).toBe(1);
    expect((await Dispositivo.findByPk(dispositivoAnteriorId))?.revocadoEn).toBeNull();
    expect(errorTecnico).toHaveBeenCalledWith('Error interno no controlado');
    expect(JSON.stringify(errorTecnico.mock.calls)).not.toContain(tokenEnConflicto);
    expect(JSON.stringify(errorTecnico.mock.calls)).not.toContain(usuario.correo);
    errorTecnico.mockRestore();
  });
});
