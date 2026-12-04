import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import argon2 from 'argon2';
import express from 'express';
import { jwtVerify } from 'jose';
import { Op } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { crearLimiteGlobal } from '../../src/middleware/rateLimit.middleware.js';
import { Dispositivo, Sesion, Usuario, VerificacionCorreo } from '../../src/models/index.js';
import {
  crearHashComprobante,
  crearHmacCorreo,
} from '../../src/utils/verificacionCorreo.js';

const PREFIJO_CORREO = 'rf01-jest-';
const CONTRASENA = 'ClaveValida1!';
const SECRETO_ACCESO = 'A'.repeat(32);
const SECRETO_RENOVACION = 'B'.repeat(32);
const SECRETO_VERIFICACION = 'C'.repeat(32);
const COMPROBANTE_INVALIDO = 'x'.repeat(43);
const EMISOR = 'clearcuent-api';
const AUDIENCIA = 'clearcuent-mobile';
// H-15: la limpieza solo toca los correos creados por esta suite, no toda la tabla.
const correosSinteticos = new Set<string>();

interface CuerpoError {
  error: {
    codigo: string;
    mensaje: string;
    detalles: Array<{ campo?: string; codigo?: string; mensaje?: string }>;
  };
}

interface CuerpoRegistro {
  datos: {
    usuario: {
      id: string;
      nombre: string;
      negocio: string;
      correo: string;
      rol: string;
      zonaHoraria: string;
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

const crearCuerpo = (
  correo = `${PREFIJO_CORREO}${randomUUID()}@example.com`,
  dispositivoId = randomUUID(),
) => {
  correosSinteticos.add(correo);
  return {
    nombre: 'Comerciante Prueba',
    negocio: 'Negocio Prueba',
    correo,
    contrasena: CONTRASENA,
    confirmarContrasena: CONTRASENA,
    aceptaPolitica: true,
    aceptaTerminos: true,
    declaraMayoriaEdad: true,
    dispositivoId,
    comprobanteVerificacion: COMPROBANTE_INVALIDO,
  };
};

// AM-48: los casos que esperan crear cuenta preparan una verificación vigente y no usada.
const crearCuerpoVerificado = async (): Promise<ReturnType<typeof crearCuerpo>> => {
  const cuerpo = crearCuerpo();
  const comprobanteVerificacion = randomBytes(32).toString('base64url');
  const ahora = new Date();
  await VerificacionCorreo.create({
    id: randomUUID(),
    correoHmac: crearHmacCorreo(cuerpo.correo),
    hashCodigo: randomBytes(32).toString('hex'),
    intentosFallidos: 0,
    expiraCodigoEn: new Date(ahora.getTime() + 15 * 60 * 1000),
    verificadoEn: ahora,
    hashComprobante: crearHashComprobante(comprobanteVerificacion),
    expiraComprobanteEn: new Date(ahora.getTime() + 15 * 60 * 1000),
    creadoEn: ahora,
    actualizadoEn: ahora,
  });
  return { ...cuerpo, comprobanteVerificacion };
};

const limpiarDatosSinteticos = async (): Promise<void> => {
  const correos = [...correosSinteticos];
  if (correos.length > 0) {
    await VerificacionCorreo.destroy({
      where: {
        correoHmac: { [Op.in]: correos.map((correo) => crearHmacCorreo(correo)) },
      },
    });
    await Usuario.destroy({ where: { correo: { [Op.in]: correos } } });
  }
  correosSinteticos.clear();
};

describe('POST /api/v1/auth/registro — RF-01', () => {
  const baseDatos = obtenerBaseDatos();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = SECRETO_ACCESO;
    process.env.JWT_REFRESH_SECRET = SECRETO_RENOVACION;
    process.env.VERIFICACION_CORREO_SECRET = SECRETO_VERIFICACION;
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

  test('RF-01 CA1: crea la cuenta MERCHANT, el dispositivo y la sesión con tokens vigentes', async () => {
    const cuerpo = await crearCuerpoVerificado();
    const correoNormalizado = cuerpo.correo.toUpperCase();

    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...cuerpo, correo: `  ${correoNormalizado}  ` });

    expect(respuesta.status).toBe(201);
    const { datos } = respuesta.body as CuerpoRegistro;
    expect(datos.usuario).toEqual({
      id: datos.usuario.id,
      nombre: cuerpo.nombre,
      negocio: cuerpo.negocio,
      correo: cuerpo.correo,
      rol: 'MERCHANT',
      zonaHoraria: 'America/Guayaquil',
    });
    expect(datos.usuario.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(datos.sesion.dispositivoId).toBe(cuerpo.dispositivoId);
    expect(respuesta.body).not.toHaveProperty('datos.usuario.hashContrasena');
    expect(respuesta.body).not.toHaveProperty('datos.sesion.hashTokenRenovacion');

    const usuario = await Usuario.findByPk(datos.usuario.id);
    expect(usuario?.correo).toBe(cuerpo.correo);
    expect(usuario?.rol).toBe('MERCHANT');
    expect(usuario?.politicaAceptadaEn.getTime()).toBe(usuario?.terminosAceptadosEn.getTime());
    expect(usuario?.politicaAceptadaEn.getTime()).toBe(
      usuario?.mayoriaEdadDeclaradaEn.getTime(),
    );

    const dispositivo = await Dispositivo.findByPk(cuerpo.dispositivoId);
    expect(dispositivo?.usuarioId).toBe(datos.usuario.id);
    expect(dispositivo?.tokenExpo).toBeNull();
    expect(dispositivo?.revocadoEn).toBeNull();

    const sesion = await Sesion.findOne({ where: { usuarioId: datos.usuario.id } });
    expect(sesion?.dispositivoId).toBe(cuerpo.dispositivoId);
    expect(sesion?.revocadaEn).toBeNull();
    expect(sesion?.hashTokenRenovacion).toBe(
      createHash('sha256').update(datos.sesion.tokenRenovacion).digest('hex'),
    );

    const acceso = await jwtVerify(
      datos.sesion.tokenAcceso,
      new TextEncoder().encode(SECRETO_ACCESO),
      { algorithms: ['HS256'], issuer: EMISOR, audience: AUDIENCIA },
    );
    expect(acceso.payload).toMatchObject({
      sub: datos.usuario.id,
      rol: 'MERCHANT',
      sid: sesion?.id,
      did: cuerpo.dispositivoId,
      tipo: 'access',
      iss: EMISOR,
      aud: AUDIENCIA,
    });
    expect((acceso.payload.exp ?? 0) - (acceso.payload.iat ?? 0)).toBe(15 * 60);

    const renovacion = await jwtVerify(
      datos.sesion.tokenRenovacion,
      new TextEncoder().encode(SECRETO_RENOVACION),
      { algorithms: ['HS256'], issuer: EMISOR, audience: AUDIENCIA },
    );
    expect(renovacion.payload).toMatchObject({
      sub: datos.usuario.id,
      sid: sesion?.id,
      did: cuerpo.dispositivoId,
      tipo: 'refresh',
    });
    expect(renovacion.payload).not.toHaveProperty('rol');
    expect((renovacion.payload.exp ?? 0) - (renovacion.payload.iat ?? 0)).toBe(30 * 24 * 60 * 60);
  });

  test('RF-01 CA2: un correo ya registrado responde 409 sin exponer datos de la cuenta', async () => {
    const cuerpo = await crearCuerpoVerificado();
    const primera = await request(crearApp()).post('/api/v1/auth/registro').send(cuerpo);
    expect(primera.status).toBe(201);

    const segunda = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...crearCuerpo(), correo: ` ${cuerpo.correo.toUpperCase()} ` });

    expect(segunda.status).toBe(409);
    const error = (segunda.body as CuerpoError).error;
    expect(error.codigo).toBe('correo_ya_registrado');
    expect(segunda.body).not.toHaveProperty('datos');
    expect(JSON.stringify(segunda.body)).not.toContain(cuerpo.nombre);
    expect(JSON.stringify(segunda.body)).not.toContain(cuerpo.negocio);
  });

  test('RF-01 CA1: normaliza espacios y conserva tildes al guardar nombre y negocio', async () => {
    const cuerpo = await crearCuerpoVerificado();
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({
        ...cuerpo,
        nombre: '  Jose\u0301   Mun\u0303oz  ',
        negocio: '  Panaderi\u0301a   San Jose\u0301  ',
      });

    expect(respuesta.status).toBe(201);
    const { datos } = respuesta.body as CuerpoRegistro;
    expect(datos.usuario.nombre).toBe('José Muñoz');
    expect(datos.usuario.negocio).toBe('Panadería San José');
    const usuario = await Usuario.findByPk(datos.usuario.id);
    expect(usuario?.nombre).toBe('José Muñoz');
    expect(usuario?.negocio).toBe('Panadería San José');
  });

  test('RF-01 CA2: una carrera que viola UNIQUE se mapea a 409 sin datos de la cuenta', async () => {
    const cuerpo = await crearCuerpoVerificado();
    const ahora = new Date();
    await Usuario.create({
      id: randomUUID(),
      nombre: 'Cuenta ajena',
      negocio: 'Negocio ajeno',
      correo: cuerpo.correo,
      hashContrasena: 'hash-sintetico-de-prueba',
      rol: 'MERCHANT',
      zonaHoraria: 'UTC',
      politicaAceptadaEn: ahora,
      terminosAceptadosEn: ahora,
      mayoriaEdadDeclaradaEn: ahora,
    });

    const espia = jest.spyOn(Usuario, 'findOne').mockResolvedValueOnce(null);
    try {
      const respuesta = await request(crearApp())
        .post('/api/v1/auth/registro')
        .send(cuerpo);

      expect(respuesta.status).toBe(409);
      expect((respuesta.body as CuerpoError).error.codigo).toBe('correo_ya_registrado');
      expect(JSON.stringify(respuesta.body)).not.toContain('Negocio ajeno');
    } finally {
      espia.mockRestore();
    }
  });

  test.each([
    ['Cor1!', 'al menos 10 caracteres'],
    ['SINMINUSCULAS123!', 'una minúscula'],
    ['sinmayusculas123!', 'una mayúscula'],
    ['SinNumerosAquí!', 'un número'],
    ['SinSimbolo123Abc', 'un símbolo'],
    ['ClaveValida1!'.repeat(6), '64 caracteres'],
  ])('RF-01 CA3: rechaza la contraseña «%s» por %s', async (contrasena, mensaje) => {
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...crearCuerpo(), contrasena, confirmarContrasena: contrasena });

    expect(respuesta.status).toBe(400);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.codigo).toBe('datos_invalidos');
    expect(error.detalles.some((detalle) => detalle.campo === 'contrasena')).toBe(true);
    expect(JSON.stringify(error.detalles)).toContain(mensaje);
    expect(JSON.stringify(respuesta.body)).not.toContain(contrasena);
  });

  test.each([
    ['Josthin', 'al menos un nombre y un apellido'],
    ['Josthin123 Ganchozo', 'únicamente letras y espacios'],
    ['Josthin-Ganchozo Cedeño', 'únicamente letras y espacios'],
  ])('RF-01 CA1: rechaza el nombre «%s» por %s', async (nombre, mensaje) => {
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...crearCuerpo(), nombre });

    expect(respuesta.status).toBe(400);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.detalles.some((detalle) => detalle.campo === 'nombre')).toBe(true);
    expect(JSON.stringify(error.detalles)).toContain(mensaje);
  });

  test.each([
    ['24/7', 'al menos una letra'],
    ['Negocio 🚀', 'caracteres no permitidos'],
    ['A', 'al menos 2 caracteres'],
  ])('RF-01 CA1: rechaza el negocio «%s» por %s', async (negocio, mensaje) => {
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...crearCuerpo(), negocio });

    expect(respuesta.status).toBe(400);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.detalles.some((detalle) => detalle.campo === 'negocio')).toBe(true);
    expect(JSON.stringify(error.detalles)).toContain(mensaje);
  });

  test.each([
    [`A ${'b'.repeat(119)}`, 'nombre', '120 caracteres'],
    [`A${'1'.repeat(80)}`, 'negocio', '80 caracteres'],
    ['Tienda\u0007', 'negocio', 'caracteres no permitidos'],
    ['Clave1!con\ncontrol', 'contrasena', 'caracteres de control'],
  ])('RF-01 CA1/CA3: rechaza frontera o control en %s', async (valor, campo, mensaje) => {
    const cuerpo = crearCuerpo();
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send(
        campo === 'contrasena'
          ? { ...cuerpo, contrasena: valor, confirmarContrasena: valor }
          : { ...cuerpo, [campo]: valor },
      );

    expect(respuesta.status).toBe(400);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.detalles.some((detalle) => detalle.campo === campo)).toBe(true);
    expect(JSON.stringify(error.detalles)).toContain(mensaje);
  });

  test.each([
    ['Abcdefg1!x', 'Ab', `A ${'b'.repeat(118)}`],
    [`Aa1!${'x'.repeat(60)}`, `A${'1'.repeat(79)}`, 'Nombre Apellido'],
    [' Abcdef1! ', 'Negocio válido', 'Nombre Apellido'],
  ])(
    'RF-01 CA1/CA3: acepta límites y conserva la contraseña de longitud %s',
    async (contrasena, negocio, nombre) => {
      const cuerpo = await crearCuerpoVerificado();
      const respuesta = await request(crearApp())
        .post('/api/v1/auth/registro')
        .send({ ...cuerpo, nombre, negocio, contrasena, confirmarContrasena: contrasena });

      expect(respuesta.status).toBe(201);
      const { datos } = respuesta.body as CuerpoRegistro;
      const usuario = await Usuario.findByPk(datos.usuario.id);
      expect(await argon2.verify(usuario?.hashContrasena ?? '', contrasena)).toBe(true);
    },
  );

  test('RF-01 CA3: rechaza una confirmación distinta sin crear la cuenta', async () => {
    const cuerpo = crearCuerpo();
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...cuerpo, confirmarContrasena: 'OtraClaveValida1!' });

    expect(respuesta.status).toBe(400);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.detalles.some((detalle) => detalle.campo === 'confirmarContrasena')).toBe(true);
    expect(
      await Usuario.count({ where: { correo: { [Op.like]: `${PREFIJO_CORREO}%@example.com` } } }),
    ).toBe(0);
  });

  test('RF-01 CA4: guarda solo hash Argon2id con los parámetros aprobados', async () => {
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send(await crearCuerpoVerificado());

    expect(respuesta.status).toBe(201);
    const { datos } = respuesta.body as CuerpoRegistro;
    const usuario = await Usuario.findByPk(datos.usuario.id);
    const hash = usuario?.hashContrasena ?? '';

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash).not.toContain(CONTRASENA);
    expect(await argon2.verify(hash, CONTRASENA)).toBe(true);
    expect(JSON.stringify(respuesta.body)).not.toContain(hash);
  });

  test('Enmienda A1: tokenExpo en uso responde 409 y no modifica el dispositivo ajeno', async () => {
    const tokenExpo = `ExpoPushToken[${randomUUID()}]`;
    const primerCuerpo = await crearCuerpoVerificado();
    const primero = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...primerCuerpo, tokenExpo });
    expect(primero.status).toBe(201);
    const primerUsuario = (primero.body as CuerpoRegistro).datos.usuario;

    const segundoCuerpo = await crearCuerpoVerificado();
    const segundo = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...segundoCuerpo, tokenExpo });

    expect(segundo.status).toBe(409);
    expect((segundo.body as CuerpoError).error.codigo).toBe('token_expo_en_uso');
    expect(segundo.body).not.toHaveProperty('datos');
    expect(
      await Usuario.count({ where: { correo: segundoCuerpo.correo } }),
    ).toBe(0);

    const dispositivoOriginal = await Dispositivo.findOne({ where: { tokenExpo } });
    expect(dispositivoOriginal?.usuarioId).toBe(primerUsuario.id);
    expect(dispositivoOriginal?.revocadoEn).toBeNull();

    const reintento = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send(segundoCuerpo);
    expect(reintento.status).toBe(201);
  });

  test('Enmienda A1: una carrera que viola UNIQUE de token_expo responde 409 sin tocar el dispositivo ajeno', async () => {
    const tokenExpo = `ExpoRace[${randomUUID()}]`;
    const primero = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...(await crearCuerpoVerificado()), tokenExpo });
    expect(primero.status).toBe(201);
    const dispositivoAntes = await Dispositivo.findOne({ where: { tokenExpo } });

    const espia = jest.spyOn(Dispositivo, 'findOne').mockResolvedValueOnce(null);
    try {
      const respuesta = await request(crearApp())
        .post('/api/v1/auth/registro')
        .send({ ...(await crearCuerpoVerificado()), tokenExpo });

      expect(respuesta.status).toBe(409);
      expect((respuesta.body as CuerpoError).error.codigo).toBe('token_expo_en_uso');
    } finally {
      espia.mockRestore();
    }

    const dispositivoDespues = await Dispositivo.findOne({ where: { tokenExpo } });
    expect(dispositivoDespues?.id).toBe(dispositivoAntes?.id);
    expect(dispositivoDespues?.usuarioId).toBe(dispositivoAntes?.usuarioId);
    expect(dispositivoDespues?.revocadoEn).toBeNull();
  });

  test('RN 5.5.5: rol=ADMIN se descarta y zonaHoraria IANA se conserva', async () => {
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...(await crearCuerpoVerificado()), rol: 'ADMIN', zonaHoraria: 'UTC' });

    expect(respuesta.status).toBe(201);
    expect((respuesta.body as CuerpoRegistro).datos.usuario.rol).toBe('MERCHANT');
    expect((respuesta.body as CuerpoRegistro).datos.usuario.zonaHoraria).toBe('UTC');
  });

  test.each([
    [{ aceptaPolitica: false }, 'aceptaPolitica'],
    [{ aceptaTerminos: false }, 'aceptaTerminos'],
    [{ declaraMayoriaEdad: false }, 'declaraMayoriaEdad'],
    [{ dispositivoId: 'no-uuid' }, 'dispositivoId'],
    [{ zonaHoraria: 'Zona/Inventada' }, 'zonaHoraria'],
    [{ tokenExpo: 'x'.repeat(513) }, 'tokenExpo'],
    [{ campoExtra: 1 }, 'campoExtra'],
  ])('RN 5.5.4: rechaza la entrada inválida %j en %s', async (cambio, campo) => {
    const respuesta = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...crearCuerpo(), ...cambio });

    expect(respuesta.status).toBe(400);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.codigo).toBe('datos_invalidos');
    if (campo === 'campoExtra') {
      expect(
        error.detalles.some(
          (detalle) =>
            detalle.codigo === 'unrecognized_keys' && detalle.mensaje?.includes(campo),
        ),
      ).toBe(true);
    } else {
      expect(error.detalles.some((detalle) => detalle.campo === campo)).toBe(true);
    }
  });

  test('RF-01 CA1: un UUID de otra cuenta responde 409 seguro y revierte la transacción', async () => {
    const dispositivoId = randomUUID();
    const primerCuerpo = await crearCuerpoVerificado();
    const primera = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...primerCuerpo, dispositivoId });
    expect(primera.status).toBe(201);

    const segundoCuerpo = await crearCuerpoVerificado();
    const segunda = await request(crearApp())
      .post('/api/v1/auth/registro')
      .send({ ...segundoCuerpo, dispositivoId });

    expect(segunda.status).toBe(409);
    expect((segunda.body as CuerpoError).error).toEqual({
      codigo: 'dispositivo_en_uso',
      mensaje: 'El dispositivo ya está asociado a otra cuenta',
      detalles: [],
    });
    expect(segunda.body).not.toHaveProperty('datos');
    expect(JSON.stringify(segunda.body)).not.toContain(primerCuerpo.correo);
    expect(JSON.stringify(segunda.body)).not.toContain(primerCuerpo.nombre);
    expect(JSON.stringify(segunda.body)).not.toContain(primerCuerpo.negocio);
    expect(JSON.stringify(segunda.body)).not.toContain(dispositivoId);
    expect(await Usuario.count({ where: { correo: segundoCuerpo.correo } })).toBe(0);

    const dispositivoOriginal = await Dispositivo.findByPk(dispositivoId);
    expect(dispositivoOriginal?.usuarioId).toBe(
      (primera.body as CuerpoRegistro).datos.usuario.id,
    );
    expect(dispositivoOriginal?.revocadoEn).toBeNull();
  });

  test('RF-01: el límite de registro es 5 por hora e incluye Retry-After', async () => {
    const app = crearApp();
    for (let intento = 0; intento < 5; intento += 1) {
      const respuesta = await request(app).post('/api/v1/auth/registro').send({});
      expect(respuesta.status).toBe(400);
    }

    const respuesta = await request(app).post('/api/v1/auth/registro').send({});
    expect(respuesta.status).toBe(429);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('limite_solicitudes');
    const reintentar = Number(respuesta.headers['retry-after']);
    expect(Number.isFinite(reintentar) && reintentar > 0).toBe(true);
    expect(reintentar).toBeLessThanOrEqual(3600);
  });

  test('Contrato Incremento A: el límite global permite 100 solicitudes cada 15 minutos', async () => {
    const app = express();
    app.use(crearLimiteGlobal());
    app.get('/prueba', (_req, res) => {
      res.status(200).json({ ok: true });
    });

    for (let intento = 0; intento < 100; intento += 1) {
      const respuesta = await request(app).get('/prueba');
      expect(respuesta.status).toBe(200);
    }

    const respuesta = await request(app).get('/prueba');
    expect(respuesta.status).toBe(429);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('limite_solicitudes');
    expect(Number(respuesta.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('Contrato Incremento A: /auth limita 30 solicitudes cada 15 minutos', async () => {
    const app = crearApp();
    for (let intento = 0; intento < 30; intento += 1) {
      const respuesta = await request(app).post('/api/v1/auth/renovar').send({});
      expect(respuesta.status).toBe(401);
    }

    const respuesta = await request(app).post('/api/v1/auth/renovar').send({});
    expect(respuesta.status).toBe(429);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('limite_solicitudes');
    expect(Number(respuesta.headers['retry-after'])).toBeGreaterThan(0);
  });
});
