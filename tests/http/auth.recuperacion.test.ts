import { randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import argon2 from 'argon2';
import { Op } from 'sequelize';
import request from 'supertest';

import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { limpiarCodigosRecuperacion } from '../../src/jobs/limpiezaCodigosRecuperacion.job.js';
import {
  CodigoRecuperacion,
  ControlOperacion,
  Dispositivo,
  IntentoAutenticacion,
  Sesion,
  SesionWeb,
  Usuario,
} from '../../src/models/index.js';
import {
  crearHashCodigoRecuperacion,
  crearHashComprobanteRecuperacion,
} from '../../src/utils/recuperacionContrasena.js';

const enviarCodigoRecuperacion = jest.fn<(correo: string, codigo: string) => Promise<void>>();

jest.unstable_mockModule('../../src/services/correo.service.js', () => ({
  enviarCodigoRecuperacion,
  enviarCodigoVerificacion: jest.fn(),
  enviarConfirmacionEliminacionCuenta: jest.fn(),
}));

const { crearApp } = await import('../../src/app.js');

const PREFIJO = 'rf03-jest-';
const CONTRASENA_ANTERIOR = 'ClaveAnterior1!';
const CONTRASENA_NUEVA = 'ClaveNuevaSegura2!';
const correos = new Set<string>();
let baseDatos: ReturnType<typeof obtenerBaseDatos>;

interface CuerpoError {
  error: { codigo: string };
}

const nuevoCorreo = (): string => {
  const correo = `${PREFIJO}${randomUUID()}@example.com`;
  correos.add(correo);
  return correo;
};

const crearUsuario = async (correo: string, rol: 'MERCHANT' | 'ADMIN' = 'MERCHANT') => {
  const ahora = new Date();
  return Usuario.create({
    id: randomUUID(),
    nombre: 'Cuenta sintética',
    negocio: 'Negocio sintético',
    correo,
    hashContrasena: await argon2.hash(CONTRASENA_ANTERIOR),
    rol,
    zonaHoraria: 'UTC',
    politicaAceptadaEn: ahora,
    terminosAceptadosEn: ahora,
    mayoriaEdadDeclaradaEn: ahora,
  });
};

const solicitar = (correo: string) =>
  request(crearApp()).post('/api/v1/auth/recuperacion/solicitar').send({ correo });

const confirmar = (correo: string, codigo: string) =>
  request(crearApp()).post('/api/v1/auth/recuperacion/confirmar').send({ correo, codigo });

const restablecer = (
  comprobanteRecuperacion: string,
  nuevaContrasena = CONTRASENA_NUEVA,
  confirmarContrasena = CONTRASENA_NUEVA,
) =>
  request(crearApp())
    .post('/api/v1/auth/recuperacion/restablecer')
    .send({ comprobanteRecuperacion, nuevaContrasena, confirmarContrasena });

const codigoEnviado = (): string => {
  const llamada = enviarCodigoRecuperacion.mock.calls.at(-1);
  if (!llamada) throw new Error('No se registró el envío sintético');
  return llamada[1];
};

const esperarInvalidacion = async (id: string): Promise<CodigoRecuperacion> => {
  const limite = Date.now() + 2_000;
  while (Date.now() < limite) {
    const registro = await CodigoRecuperacion.findByPk(id);
    if (registro?.invalidadoEn) return registro;
    await new Promise<void>((resolver) => setTimeout(resolver, 25));
  }
  throw new Error('El código sintético no fue invalidado a tiempo');
};

const limpiar = async (): Promise<void> => {
  const lista = [...correos];
  if (lista.length === 0) return;
  await IntentoAutenticacion.destroy({ where: { correo: { [Op.in]: lista } } });
  await Usuario.destroy({ where: { correo: { [Op.in]: lista } } });
  correos.clear();
};

describe('POST /api/v1/auth/recuperacion — RF-03 CA1-CA4', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = 'A'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'B'.repeat(32);
    process.env.VERIFICACION_CORREO_SECRET = 'C'.repeat(32);
    process.env.RECOVERY_CODE_SECRET = 'D'.repeat(32);
    baseDatos = obtenerBaseDatos();
    await baseDatos.authenticate();
    await limpiar();
  });

  beforeEach(() => {
    enviarCodigoRecuperacion.mockReset();
    enviarCodigoRecuperacion.mockResolvedValue(undefined);
  });

  afterEach(limpiar);

  afterAll(async () => {
    await baseDatos.close();
  });

  test('RF-03 CA1/CA4: MERCHANT recibe 202 opaco y persiste solo HMAC con vigencia de 15 minutos', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);

    const respuesta = await solicitar(`  ${correo.toUpperCase()}  `);

    expect(respuesta.status).toBe(202);
    expect(respuesta.body).toEqual({
      datos: { mensaje: 'Si el correo está registrado, recibirás un código.' },
    });
    expect(enviarCodigoRecuperacion).toHaveBeenCalledTimes(1);
    expect(enviarCodigoRecuperacion).toHaveBeenCalledWith(correo, expect.stringMatching(/^\d{6}$/));

    const codigo = codigoEnviado();
    const registro = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });
    expect(registro).not.toBeNull();
    expect(registro?.hashCodigo).toBe(crearHashCodigoRecuperacion(usuario.id, codigo));
    expect(registro?.hashCodigo).not.toContain(codigo);
    expect(registro?.intentosFallidos).toBe(0);
    const vigencia = (registro?.expiraEn.getTime() ?? 0) - (registro?.creadoEn.getTime() ?? 0);
    // creado_en se asigna al insertar, unos milisegundos después del reloj serializado del servicio.
    expect(vigencia).toBeGreaterThanOrEqual(15 * 60 * 1000 - 1_000);
    expect(vigencia).toBeLessThanOrEqual(15 * 60 * 1000);
  });

  test.each([
    ['correo inexistente', undefined],
    ['cuenta ADMIN', 'ADMIN' as const],
  ])('RF-03 CA1/RNF-04: %s conserva el mismo 202 y no envía código', async (_caso, rol) => {
    const correo = nuevoCorreo();
    if (rol) await crearUsuario(correo, rol);

    const respuesta = await solicitar(correo);

    expect(respuesta.status).toBe(202);
    expect(respuesta.body).toEqual({
      datos: { mensaje: 'Si el correo está registrado, recibirás un código.' },
    });
    expect(enviarCodigoRecuperacion).not.toHaveBeenCalled();
  });

  test('RF-03 CA1/RNF-04: un fallo SMTP conserva el 202 e invalida el código sin revelarlo', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    enviarCodigoRecuperacion.mockRejectedValueOnce(new Error('fallo SMTP sintético'));

    const respuesta = await solicitar(correo);

    expect(respuesta.status).toBe(202);
    expect(respuesta.body).toEqual({
      datos: { mensaje: 'Si el correo está registrado, recibirás un código.' },
    });
    const registro = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });
    expect(registro).not.toBeNull();
    expect((await esperarInvalidacion(registro?.id ?? '')).invalidadoEn).not.toBeNull();
  });

  test('RF-03 CA4: garantiza 60 segundos entre solicitudes y máximo cinco en una hora deslizante', async () => {
    const correo = nuevoCorreo();
    const app = crearApp();
    let ahora = Date.now();
    const reloj = jest.spyOn(Date, 'now').mockImplementation(() => ahora);
    try {
      expect(
        (await request(app).post('/api/v1/auth/recuperacion/solicitar').send({ correo })).status,
      ).toBe(202);
      ahora += 59_999;
      const anticipada = await request(app)
        .post('/api/v1/auth/recuperacion/solicitar')
        .send({ correo });
      expect(anticipada.status).toBe(429);
      expect(anticipada.headers['retry-after']).toBe('1');

      ahora += 1;
      for (let numero = 2; numero <= 5; numero += 1) {
        const respuesta = await request(app)
          .post('/api/v1/auth/recuperacion/solicitar')
          .send({ correo });
        expect(respuesta.status).toBe(202);
        ahora += 60_000;
      }
      const sexta = await request(app).post('/api/v1/auth/recuperacion/solicitar').send({ correo });
      expect(sexta.status).toBe(429);
      expect(Number(sexta.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      reloj.mockRestore();
    }
  });

  test.each([
    ['correo inexistente', undefined],
    ['cuenta ADMIN', 'ADMIN' as const],
  ])('RF-03 CA2/RNF-04: confirmar para %s usa el mismo error opaco', async (_caso, rol) => {
    const correo = nuevoCorreo();
    if (rol) await crearUsuario(correo, rol);

    const respuesta = await confirmar(correo, '123456');

    expect(respuesta.status).toBe(400);
    expect(respuesta.body).toEqual({
      error: {
        codigo: 'codigo_invalido_o_vencido',
        mensaje: 'El código no es válido o ha vencido',
        detalles: [],
      },
    });
  });

  test('RF-03 CA2/RNF-04: un comprobante desconocido usa el error opaco de restablecimiento', async () => {
    const respuesta = await restablecer(randomUUID());

    expect(respuesta.status).toBe(400);
    expect(respuesta.body).toEqual({
      error: {
        codigo: 'comprobante_invalido_o_vencido',
        mensaje: 'El comprobante no es válido o ha vencido',
        detalles: [],
      },
    });
  });

  test('RF-03 CA4: confirmar limita la sexta llamada por IP y por HMAC del correo', async () => {
    const appLimiteIp = crearApp();
    appLimiteIp.set('trust proxy', 1);
    for (let intento = 0; intento < 5; intento += 1) {
      const respuesta = await request(appLimiteIp)
        .post('/api/v1/auth/recuperacion/confirmar')
        .set('X-Forwarded-For', '198.51.100.40')
        .send({ correo: nuevoCorreo(), codigo: '123456' });
      expect(respuesta.status).toBe(400);
    }
    const sextaIp = await request(appLimiteIp)
      .post('/api/v1/auth/recuperacion/confirmar')
      .set('X-Forwarded-For', '198.51.100.40')
      .send({ correo: nuevoCorreo(), codigo: '123456' });
    expect(sextaIp.status).toBe(429);
    expect(Number(sextaIp.headers['retry-after'])).toBeGreaterThan(0);

    const appLimiteCorreo = crearApp();
    appLimiteCorreo.set('trust proxy', 1);
    const correo = nuevoCorreo();
    for (let intento = 0; intento < 5; intento += 1) {
      const respuesta = await request(appLimiteCorreo)
        .post('/api/v1/auth/recuperacion/confirmar')
        .set('X-Forwarded-For', `198.51.100.${50 + intento}`)
        .send({ correo, codigo: '123456' });
      expect(respuesta.status).toBe(400);
    }
    const sextaCorreo = await request(appLimiteCorreo)
      .post('/api/v1/auth/recuperacion/confirmar')
      .set('X-Forwarded-For', '198.51.100.60')
      .send({ correo, codigo: '123456' });
    expect(sextaCorreo.status).toBe(429);
    expect(Number(sextaCorreo.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('RF-03 CA4: restablecer limita la sexta llamada por IP y por HMAC del comprobante', async () => {
    const appLimiteIp = crearApp();
    appLimiteIp.set('trust proxy', 1);
    for (let intento = 0; intento < 5; intento += 1) {
      const respuesta = await request(appLimiteIp)
        .post('/api/v1/auth/recuperacion/restablecer')
        .set('X-Forwarded-For', '198.51.100.70')
        .send({
          comprobanteRecuperacion: randomUUID(),
          nuevaContrasena: CONTRASENA_NUEVA,
          confirmarContrasena: CONTRASENA_NUEVA,
        });
      expect(respuesta.status).toBe(400);
    }
    const sextaIp = await request(appLimiteIp)
      .post('/api/v1/auth/recuperacion/restablecer')
      .set('X-Forwarded-For', '198.51.100.70')
      .send({
        comprobanteRecuperacion: randomUUID(),
        nuevaContrasena: CONTRASENA_NUEVA,
        confirmarContrasena: CONTRASENA_NUEVA,
      });
    expect(sextaIp.status).toBe(429);
    expect(Number(sextaIp.headers['retry-after'])).toBeGreaterThan(0);

    const appLimiteComprobante = crearApp();
    appLimiteComprobante.set('trust proxy', 1);
    const comprobanteRecuperacion = randomUUID();
    for (let intento = 0; intento < 5; intento += 1) {
      const respuesta = await request(appLimiteComprobante)
        .post('/api/v1/auth/recuperacion/restablecer')
        .set('X-Forwarded-For', `198.51.100.${80 + intento}`)
        .send({
          comprobanteRecuperacion,
          nuevaContrasena: CONTRASENA_NUEVA,
          confirmarContrasena: CONTRASENA_NUEVA,
        });
      expect(respuesta.status).toBe(400);
    }
    const sextaComprobante = await request(appLimiteComprobante)
      .post('/api/v1/auth/recuperacion/restablecer')
      .set('X-Forwarded-For', '198.51.100.90')
      .send({
        comprobanteRecuperacion,
        nuevaContrasena: CONTRASENA_NUEVA,
        confirmarContrasena: CONTRASENA_NUEVA,
      });
    expect(sextaComprobante.status).toBe(429);
    expect(Number(sextaComprobante.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('RF-03 CA4: el quinto código incorrecto persiste el contador e invalida el código', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    await solicitar(correo);
    const codigoValido = codigoEnviado();
    const codigoIncorrecto = codigoValido === '000000' ? '000001' : '000000';
    const app = crearApp();

    for (let intento = 1; intento <= 5; intento += 1) {
      const respuesta = await request(app)
        .post('/api/v1/auth/recuperacion/confirmar')
        .send({ correo, codigo: codigoIncorrecto });
      expect(respuesta.status).toBe(400);
      expect((respuesta.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
    }

    const registro = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });
    expect(registro?.intentosFallidos).toBe(5);
    expect(registro?.invalidadoEn).not.toBeNull();

    const agotado = await confirmar(correo, codigoValido);
    expect(agotado.status).toBe(400);
    expect((agotado.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
  });

  test('RF-03 CA4: un código vencido usa el mismo error genérico', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    const creadoEn = new Date(Date.now() - 16 * 60 * 1000);
    const codigo = '123456';
    await CodigoRecuperacion.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      hashCodigo: crearHashCodigoRecuperacion(usuario.id, codigo),
      intentosFallidos: 0,
      expiraEn: new Date(creadoEn.getTime() + 15 * 60 * 1000),
      creadoEn,
      actualizadoEn: creadoEn,
    });

    const respuesta = await confirmar(correo, codigo);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
  });

  test('RF-03 CA2/CA4: confirmar guarda solo el hash del comprobante y lo entrega por 10 minutos', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    await solicitar(correo);

    const respuesta = await confirmar(correo, codigoEnviado());

    expect(respuesta.status).toBe(200);
    const datos = (
      respuesta.body as { datos: { comprobanteRecuperacion: string; expiraEn: string } }
    ).datos;
    expect(datos.comprobanteRecuperacion).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Date(datos.expiraEn).getTime()).toBeGreaterThan(Date.now());

    const registro = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });
    expect(registro?.usadoEn).not.toBeNull();
    expect(registro?.hashComprobante).toBe(
      crearHashComprobanteRecuperacion(datos.comprobanteRecuperacion),
    );
    expect(registro?.hashComprobante).not.toContain(datos.comprobanteRecuperacion);
    const vigencia =
      (registro?.expiraComprobanteEn?.getTime() ?? 0) - (registro?.usadoEn?.getTime() ?? 0);
    expect(vigencia).toBe(10 * 60 * 1000);
  });

  test('RF-03 CA2/CA4: un comprobante vencido usa el mismo error genérico', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    const ahora = new Date();
    const comprobante = 'comprobante-vencido-sintetico';
    const creadoEn = new Date(ahora.getTime() - 20 * 60 * 1000);
    await CodigoRecuperacion.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      hashCodigo: crearHashCodigoRecuperacion(usuario.id, '123456'),
      intentosFallidos: 0,
      expiraEn: new Date(ahora.getTime() - 12 * 60 * 1000),
      usadoEn: new Date(ahora.getTime() - 11 * 60 * 1000),
      hashComprobante: crearHashComprobanteRecuperacion(comprobante),
      expiraComprobanteEn: new Date(ahora.getTime() - 60 * 1000),
      creadoEn,
      actualizadoEn: creadoEn,
    });

    const respuesta = await restablecer(comprobante);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('comprobante_invalido_o_vencido');
  });

  test.each([
    ['menos de 10 caracteres', 'Ab1!xyz'],
    ['sin mayúscula', 'clave1!segura'],
    ['sin minúscula', 'CLAVE1!SEGURA'],
    ['sin número', 'Clave!Segura'],
    ['sin símbolo', 'Clave1Segura'],
    ['más de 64 caracteres', `Aa1!${'x'.repeat(61)}`],
  ])('RF-03 CA2: rechaza una contraseña %s con datos_invalidos', async (_caso, contrasena) => {
    const respuesta = await restablecer(randomUUID(), contrasena, contrasena);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('datos_invalidos');
    const detalles = (respuesta.body as { error: { detalles: Array<{ campo: string }> } }).error
      .detalles;
    expect(detalles.some((detalle) => detalle.campo === 'nuevaContrasena')).toBe(true);
  });

  test('RF-03 CA2/CA3: comprobante válido cambia la clave, limpia bloqueo y revoca sesiones', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    const dispositivo = await Dispositivo.create({ id: randomUUID(), usuarioId: usuario.id });
    await Sesion.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      dispositivoId: dispositivo.id,
      hashTokenRenovacion: randomUUID(),
      expiraEn: new Date(Date.now() + 60 * 60 * 1000),
    });
    await IntentoAutenticacion.create({
      id: randomUUID(),
      correo,
      intentosFallidos: 5,
      bloqueadoHasta: new Date(Date.now() + 15 * 60 * 1000),
      ultimoIntentoEn: new Date(),
    });
    await solicitar(correo);
    const codigo = codigoEnviado();
    const confirmacion = await confirmar(correo, codigo);
    const comprobante = (confirmacion.body as { datos: { comprobanteRecuperacion: string } }).datos
      .comprobanteRecuperacion;

    const respuesta = await restablecer(comprobante);

    expect(respuesta.status).toBe(204);
    expect(respuesta.text).toBe('');
    await usuario.reload();
    expect(usuario.hashContrasena).not.toBeNull();
    if (!usuario.hashContrasena) {
      throw new Error('hashContrasena no generado');
    }
    expect(await argon2.verify(usuario.hashContrasena, CONTRASENA_NUEVA)).toBe(true);
    expect(await IntentoAutenticacion.count({ where: { correo } })).toBe(0);
    const sesion = await Sesion.findOne({ where: { usuarioId: usuario.id } });
    expect(sesion?.revocadaEn).not.toBeNull();
    await dispositivo.reload();
    expect(dispositivo.revocadoEn).toBeNull();
    const registro = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });
    expect(registro?.comprobanteUsadoEn).not.toBeNull();

    const reutilizacion = await restablecer(comprobante);
    expect(reutilizacion.status).toBe(400);
    expect((reutilizacion.body as CuerpoError).error.codigo).toBe('comprobante_invalido_o_vencido');

    const codigoReutilizado = await confirmar(correo, codigo);
    expect(codigoReutilizado.status).toBe(400);
    expect((codigoReutilizado.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
  });

  test('RF-03 CA2/CA3: dos confirmaciones concurrentes consumen el código una sola vez', async () => {
    const correo = nuevoCorreo();
    await crearUsuario(correo);
    await solicitar(correo);
    const codigo = codigoEnviado();
    const app = crearApp();

    const respuestas = await Promise.all([
      request(app).post('/api/v1/auth/recuperacion/confirmar').send({ correo, codigo }),
      request(app).post('/api/v1/auth/recuperacion/confirmar').send({ correo, codigo }),
    ]);

    expect(respuestas.map((respuesta) => respuesta.status).sort()).toEqual([200, 400]);
  });

  test('RF-03 CA2/CA3: dos restablecimientos concurrentes consumen el comprobante una sola vez', async () => {
    const correo = nuevoCorreo();
    await crearUsuario(correo);
    await solicitar(correo);
    const confirmacion = await confirmar(correo, codigoEnviado());
    const comprobante = (confirmacion.body as { datos: { comprobanteRecuperacion: string } }).datos
      .comprobanteRecuperacion;
    const app = crearApp();
    const cuerpo = {
      comprobanteRecuperacion: comprobante,
      nuevaContrasena: CONTRASENA_NUEVA,
      confirmarContrasena: CONTRASENA_NUEVA,
    };

    const respuestas = await Promise.all([
      request(app).post('/api/v1/auth/recuperacion/restablecer').send(cuerpo),
      request(app).post('/api/v1/auth/recuperacion/restablecer').send(cuerpo),
    ]);

    expect(respuestas.map((respuesta) => respuesta.status).sort()).toEqual([204, 400]);
  });

  test('RF-03 CA2/CA3: un fallo al revocar sesiones revierte contraseña, comprobante y bloqueo', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    await IntentoAutenticacion.create({
      id: randomUUID(),
      correo,
      intentosFallidos: 2,
      bloqueadoHasta: null,
      ultimoIntentoEn: new Date(),
    });
    await solicitar(correo);
    const confirmacion = await confirmar(correo, codigoEnviado());
    const comprobante = (confirmacion.body as { datos: { comprobanteRecuperacion: string } }).datos
      .comprobanteRecuperacion;
    const hashAnterior = usuario.hashContrasena;
    const falloSesion = jest
      .spyOn(Sesion, 'update')
      .mockRejectedValueOnce(new Error('fallo sintético'));
    const errorTecnico = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const respuesta = await restablecer(comprobante);
      expect(respuesta.status).toBe(500);
    } finally {
      falloSesion.mockRestore();
      errorTecnico.mockRestore();
    }

    await usuario.reload();
    expect(usuario.hashContrasena).toBe(hashAnterior);
    expect(await IntentoAutenticacion.count({ where: { correo } })).toBe(1);
    const registro = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });
    expect(registro?.comprobanteUsadoEn).toBeNull();
  });

  test('RF-03 CA4: una solicitud nueva invalida el código pendiente y el comprobante activo', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    await solicitar(correo);
    const confirmacion = await confirmar(correo, codigoEnviado());
    const comprobante = (confirmacion.body as { datos: { comprobanteRecuperacion: string } }).datos
      .comprobanteRecuperacion;
    const anterior = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });

    await solicitar(correo);

    await anterior?.reload();
    expect(anterior?.invalidadoEn).not.toBeNull();
    expect(await CodigoRecuperacion.count({ where: { usuarioId: usuario.id } })).toBe(2);

    const rechazado = await restablecer(comprobante);
    expect(rechazado.status).toBe(400);
    expect((rechazado.body as CuerpoError).error.codigo).toBe('comprobante_invalido_o_vencido');
  });

  test('RF-03 CA4: tras la espera de 60 segundos la nueva solicitud invalida el código anterior', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    const app = crearApp();
    let ahora = Date.now();
    const reloj = jest.spyOn(Date, 'now').mockImplementation(() => ahora);
    try {
      expect(
        (await request(app).post('/api/v1/auth/recuperacion/solicitar').send({ correo })).status,
      ).toBe(202);
      const anterior = await CodigoRecuperacion.findOne({ where: { usuarioId: usuario.id } });

      ahora += 60_000;
      expect(
        (await request(app).post('/api/v1/auth/recuperacion/solicitar').send({ correo })).status,
      ).toBe(202);

      await anterior?.reload();
      expect(anterior?.invalidadoEn).not.toBeNull();
    } finally {
      reloj.mockRestore();
    }
  });

  test('RF-03 CA4: la limpieza elimina códigos y comprobantes terminales después de 24 horas', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    const creadoEn = new Date(Date.now() - 26 * 60 * 60 * 1000);
    const registro = await CodigoRecuperacion.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      hashCodigo: crearHashCodigoRecuperacion(usuario.id, '654321'),
      intentosFallidos: 0,
      expiraEn: new Date(creadoEn.getTime() + 15 * 60 * 1000),
      invalidadoEn: new Date(Date.now() - 25 * 60 * 60 * 1000),
      creadoEn,
      actualizadoEn: creadoEn,
    });

    await limpiarCodigosRecuperacion();

    expect(await CodigoRecuperacion.findByPk(registro.id)).toBeNull();
  });

  test('P0.2 / RF-03: restablecer contraseña revoca SesionWeb activas y bloquea C-01 si web_activo sin afectar otra cuenta', async () => {
    const correo = nuevoCorreo();
    const correoAjeno = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    const usuarioAjeno = await crearUsuario(correoAjeno);
    const ahora = new Date();
    const expira = new Date(Date.now() + 30 * 60 * 1000);

    const sesionWeb1 = await SesionWeb.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      rol: 'MERCHANT',
      hashVerificador: 'a'.repeat(64),
      hashCsrf: 'b'.repeat(64),
      creadoEn: ahora,
      expiraEn: expira,
    });
    const sesionWeb2 = await SesionWeb.create({
      id: randomUUID(),
      usuarioId: usuario.id,
      rol: 'MERCHANT',
      hashVerificador: 'c'.repeat(64),
      hashCsrf: 'd'.repeat(64),
      creadoEn: ahora,
      expiraEn: expira,
    });
    const sesionWebAjena = await SesionWeb.create({
      id: randomUUID(),
      usuarioId: usuarioAjeno.id,
      rol: 'MERCHANT',
      hashVerificador: 'e'.repeat(64),
      hashCsrf: 'f'.repeat(64),
      creadoEn: ahora,
      expiraEn: expira,
    });

    await ControlOperacion.create({
      usuarioId: usuario.id,
      estado: 'web_activo',
      titular: 'web',
      version: 3,
      sesionWebId: sesionWeb1.id,
      requiereConciliacion: false,
      movilCompatible: true,
    });
    await ControlOperacion.create({
      usuarioId: usuarioAjeno.id,
      estado: 'web_activo',
      titular: 'web',
      version: 2,
      sesionWebId: sesionWebAjena.id,
      requiereConciliacion: false,
      movilCompatible: true,
    });

    expect((await solicitar(correo)).status).toBe(202);
    const conf = await confirmar(correo, codigoEnviado());
    expect(conf.status).toBe(200);
    const { comprobanteRecuperacion } = (
      conf.body as { datos: { comprobanteRecuperacion: string } }
    ).datos;

    const resp = await restablecer(comprobanteRecuperacion);
    expect(resp.status).toBe(204);

    await sesionWeb1.reload();
    await sesionWeb2.reload();
    await sesionWebAjena.reload();
    expect(sesionWeb1.revocadoEn).not.toBeNull();
    expect(sesionWeb1.motivoRevocacion).toBe('recuperacion_contrasena');
    expect(sesionWeb2.revocadoEn).not.toBeNull();
    expect(sesionWebAjena.revocadoEn).toBeNull();

    const control = await ControlOperacion.findByPk(usuario.id);
    expect(control?.estado).toBe('recuperacion_pendiente');
    expect(control?.titular).toBe('ninguno');
    expect(control?.sesionWebId).toBeNull();
    expect(control?.requiereConciliacion).toBe(true);
    expect(control?.motivoBloqueo).toBe('recuperacion_contrasena');
    expect(Number(control?.version)).toBe(4);

    const controlAjeno = await ControlOperacion.findByPk(usuarioAjeno.id);
    expect(controlAjeno?.estado).toBe('web_activo');
    expect(controlAjeno?.sesionWebId).toBe(sesionWebAjena.id);
  });

  test('P0.2 / RF-01 CA3: /web/auth/contrasena rechaza contraseña sin símbolo o menor a 10 caracteres', async () => {
    const correo = nuevoCorreo();
    const usuario = await crearUsuario(correo);
    const app = crearApp();
    const agent = request.agent(app);

    const csrfRes = await agent.get('/api/v1/web/auth/csrf');
    expect(csrfRes.status).toBe(200);
    const csrfToken = (csrfRes.body as { tokenCsrf: string }).tokenCsrf;

    const loginRes = await agent
      .post('/api/v1/web/auth/login')
      .set('x-csrf-token', csrfToken)
      .send({ correo, contrasena: CONTRASENA_ANTERIOR });
    expect(loginRes.status).toBe(200);
    const sesionRes = await agent.get('/api/v1/web/auth/sesion');
    const authCsrf = (sesionRes.body as { tokenCsrf?: string }).tokenCsrf ?? csrfToken;

    const debil = await agent
      .post('/api/v1/web/auth/contrasena')
      .set('x-csrf-token', authCsrf)
      .send({ contrasenaActual: CONTRASENA_ANTERIOR, contrasenaNueva: 'Clave1234' });
    expect(debil.status).toBe(400);

    const valida = await agent
      .post('/api/v1/web/auth/contrasena')
      .set('x-csrf-token', authCsrf)
      .send({ contrasenaActual: CONTRASENA_ANTERIOR, contrasenaNueva: CONTRASENA_NUEVA });
    expect(valida.status).toBe(200);
    await usuario.reload();
    expect(await argon2.verify(usuario.hashContrasena ?? '', CONTRASENA_NUEVA)).toBe(true);
  });
});
