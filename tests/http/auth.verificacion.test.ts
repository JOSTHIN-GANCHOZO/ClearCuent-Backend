import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import express from 'express';
import { Op } from 'sequelize';
import request from 'supertest';

import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { obtenerSecretoVerificacionCorreo } from '../../src/config/entorno.js';
import {
  crearLimiteRegistro,
  crearLimiteVerificacionCorreo,
  crearLimiteVerificacionCorreoHora,
} from '../../src/middleware/rateLimit.middleware.js';
import { Usuario, VerificacionCorreo } from '../../src/models/index.js';
import type { VerificacionCorreo as VerificacionCorreoModelo } from '../../src/models/verificacionCorreo.model.js';
import { crearHashCodigo, crearHashComprobante, crearHmacCorreo } from '../../src/utils/verificacionCorreo.js';

const PREFIJO_CORREO = 'rf01-verif-jest-';
const CONTRASENA = 'ClaveValida1!';
const SECRETO_ACCESO = 'D'.repeat(32);
const SECRETO_RENOVACION = 'E'.repeat(32);
const SECRETO_VERIFICACION = 'F'.repeat(32);
const correosSinteticos = new Set<string>();

// H-2/H-9: el transporte real se reemplaza antes de cargar la app; así la suite
// comprueba el 202/503 sin abrir SMTP ni depender de credenciales de Brevo.
const enviarCodigoVerificacion = jest.fn<(correo: string, codigo: string) => Promise<void>>();

jest.unstable_mockModule('../../src/services/correo.service.js', () => ({
  enviarCodigoVerificacion,
  enviarConfirmacionEliminacionCuenta: jest.fn(),
}));

const { crearApp } = await import('../../src/app.js');

interface CuerpoError {
  error: {
    codigo: string;
    mensaje: string;
    detalles: Array<{ campo?: string; codigo?: string; mensaje?: string }>;
  };
}

interface CuerpoSolicitud {
  datos: { mensaje: string };
}

interface CuerpoConfirmacion {
  datos: { comprobanteVerificacion: string };
}

let baseDatos: ReturnType<typeof obtenerBaseDatos>;

const crearCorreo = (): string => {
  const correo = `${PREFIJO_CORREO}${randomUUID()}@example.com`;
  correosSinteticos.add(correo);
  return correo;
};

const limpiarDatosSinteticos = async (): Promise<void> => {
  const correos = [...correosSinteticos];
  if (correos.length === 0) return;

  await VerificacionCorreo.destroy({
    where: {
      correoHmac: { [Op.in]: correos.map((correo) => crearHmacCorreo(correo)) },
    },
  });
  await Usuario.destroy({ where: { correo: { [Op.in]: correos } } });
  correosSinteticos.clear();
};

const crearCuerpoRegistro = (
  correo: string,
  comprobanteVerificacion = 'x'.repeat(43),
  dispositivoId = randomUUID(),
) => ({
  nombre: 'Comerciante Prueba',
  negocio: 'Negocio Prueba',
  correo,
  contrasena: CONTRASENA,
  confirmarContrasena: CONTRASENA,
  aceptaPolitica: true,
  aceptaTerminos: true,
  declaraMayoriaEdad: true,
  dispositivoId,
  comprobanteVerificacion,
});

const crearUsuario = async (correo: string): Promise<void> => {
  const ahora = new Date();
  await Usuario.create({
    id: randomUUID(),
    nombre: 'Cuenta existente',
    negocio: 'Negocio existente',
    correo,
    hashContrasena: 'hash-sintetico-de-prueba',
    rol: 'MERCHANT',
    zonaHoraria: 'UTC',
    politicaAceptadaEn: ahora,
    terminosAceptadosEn: ahora,
    mayoriaEdadDeclaradaEn: ahora,
  });
};

const solicitar = (app: express.Express, correo: string) =>
  request(app).post('/api/v1/auth/registro/verificacion/solicitar').send({ correo });

const confirmar = (app: express.Express, correo: string, codigo: string) =>
  request(app)
    .post('/api/v1/auth/registro/verificacion/confirmar')
    .send({ correo, codigo });

const ultimoCodigoEnviado = (): { correo: string; codigo: string } => {
  const llamada = enviarCodigoVerificacion.mock.calls.at(-1);
  if (!llamada) throw new Error('La suite no registró ningún envío de código');
  return { correo: llamada[0], codigo: llamada[1] };
};

const solicitarConCodigo = async (
  app: express.Express,
  correo: string,
): Promise<string> => {
  const respuesta = await solicitar(app, correo);
  expect(respuesta.status).toBe(202);
  const envio = ultimoCodigoEnviado();
  expect(envio.correo).toBe(correo);
  expect(envio.codigo).toMatch(/^\d{6}$/);
  return envio.codigo;
};

const verificarCorreo = async (
  app: express.Express,
  correo: string,
): Promise<string> => {
  const codigo = await solicitarConCodigo(app, correo);
  const respuesta = await confirmar(app, correo, codigo);
  expect(respuesta.status).toBe(200);
  const comprobante = (respuesta.body as CuerpoConfirmacion).datos.comprobanteVerificacion;
  expect(typeof comprobante).toBe('string');
  return comprobante;
};

const crearVerificacion = async (opciones: {
  correo: string;
  codigo?: string;
  comprobante?: string;
  creadoEn?: Date;
  expiraCodigoEn?: Date;
  verificadoEn?: Date | null;
  expiraComprobanteEn?: Date | null;
  intentosFallidos?: number;
}): Promise<VerificacionCorreoModelo> => {
  const ahora = new Date();
  const correoHmac = crearHmacCorreo(opciones.correo);
  return VerificacionCorreo.create({
    id: randomUUID(),
    correoHmac,
    hashCodigo: crearHashCodigo(correoHmac, opciones.codigo ?? '123456'),
    intentosFallidos: opciones.intentosFallidos ?? 0,
    expiraCodigoEn: opciones.expiraCodigoEn ?? new Date(ahora.getTime() + 15 * 60 * 1000),
    verificadoEn: opciones.verificadoEn ?? null,
    hashComprobante: opciones.comprobante
      ? crearHashComprobante(opciones.comprobante)
      : null,
    expiraComprobanteEn: opciones.expiraComprobanteEn ?? null,
    creadoEn: opciones.creadoEn ?? ahora,
    actualizadoEn: ahora,
  });
};

describe('POST /api/v1/auth/registro/verificacion — AM-48/RF-01 CA6', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = SECRETO_ACCESO;
    process.env.JWT_REFRESH_SECRET = SECRETO_RENOVACION;
    process.env.VERIFICACION_CORREO_SECRET = SECRETO_VERIFICACION;
    baseDatos = obtenerBaseDatos();
    await baseDatos.authenticate();
    await limpiarDatosSinteticos();
  });

  beforeEach(() => {
    enviarCodigoVerificacion.mockResolvedValue(undefined);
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

  test('RF-01 CA6: solicitar responde 202 solo tras aceptar el envío y no crea usuario', async () => {
    const app = crearApp();
    const correo = crearCorreo();

    const respuesta = await solicitar(app, `  ${correo.toUpperCase()}  `);

    expect(respuesta.status).toBe(202);
    expect((respuesta.body as CuerpoSolicitud).datos).toEqual({ mensaje: 'Código enviado' });
    expect(enviarCodigoVerificacion).toHaveBeenCalledTimes(1);

    const envio = ultimoCodigoEnviado();
    expect(envio.correo).toBe(correo);
    expect(envio.codigo).toMatch(/^\d{6}$/);
    expect(JSON.stringify(respuesta.body)).not.toContain(envio.codigo);

    expect(await Usuario.count({ where: { correo } })).toBe(0);
    const verificacion = await VerificacionCorreo.findOne({
      where: { correoHmac: crearHmacCorreo(correo) },
    });
    expect(verificacion).not.toBeNull();
    expect(verificacion?.correoHmac).not.toContain(correo);
    expect(verificacion?.hashCodigo).not.toBe(envio.codigo);
    expect(JSON.stringify(verificacion)).not.toContain(correo);
    expect(JSON.stringify(verificacion)).not.toContain(envio.codigo);
  });

  test('RF-01 CA6: un correo ya registrado responde 409 sin enviar ni revelar la cuenta', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    await crearUsuario(correo);

    const respuesta = await solicitar(app, correo);

    expect(respuesta.status).toBe(409);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.codigo).toBe('correo_ya_registrado');
    expect(error.mensaje).not.toContain('Cuenta existente');
    expect(error.mensaje).not.toContain('Negocio existente');
    expect(enviarCodigoVerificacion).not.toHaveBeenCalled();
  });

  test('RF-01 CA6: un fallo SMTP responde 503, invalida el código y no deja verificarlo', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    enviarCodigoVerificacion.mockRejectedValueOnce(new Error('smtp caido sintetico'));

    const respuesta = await solicitar(app, correo);

    expect(respuesta.status).toBe(503);
    const error = (respuesta.body as CuerpoError).error;
    expect(error.codigo).toBe('servicio_no_disponible');
    expect(JSON.stringify(respuesta.body)).not.toContain('smtp caido sintetico');

    const envio = ultimoCodigoEnviado();
    const verificacion = await VerificacionCorreo.findOne({
      where: { correoHmac: crearHmacCorreo(correo) },
    });
    expect(verificacion?.invalidadoEn).not.toBeNull();

    const confirmacion = await confirmar(app, correo, envio.codigo);
    expect(confirmacion.status).toBe(400);
    expect((confirmacion.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
  });

  test('RF-01 CA6: confirmar devuelve un comprobante de un uso y guarda solo su hash', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const codigo = await solicitarConCodigo(app, correo);

    const respuesta = await confirmar(app, correo, codigo);

    expect(respuesta.status).toBe(200);
    const comprobante = (respuesta.body as CuerpoConfirmacion).datos.comprobanteVerificacion;
    expect(comprobante).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(comprobante).not.toBe(codigo);
    expect(JSON.stringify(respuesta.body)).not.toContain(codigo);

    const verificacion = await VerificacionCorreo.findOne({
      where: { correoHmac: crearHmacCorreo(correo) },
    });
    expect(verificacion?.verificadoEn).not.toBeNull();
    expect(verificacion?.hashComprobante).toBe(
      createHash('sha256').update(comprobante).digest('hex'),
    );
    expect(verificacion?.hashComprobante).not.toBe(comprobante);
    expect(
      (verificacion?.expiraComprobanteEn?.getTime() ?? 0) -
        (verificacion?.verificadoEn?.getTime() ?? 0),
    ).toBe(15 * 60 * 1000);

    const segunda = await confirmar(app, correo, codigo);
    expect(segunda.status).toBe(400);
    expect((segunda.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
  });

  test('RF-01 CA6: el quinto código incorrecto agota el intento y ya no valida el correcto', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const codigo = await solicitarConCodigo(app, correo);
    const incorrecto = codigo === '000000' ? '111111' : '000000';

    for (let intento = 1; intento <= 4; intento += 1) {
      const respuesta = await confirmar(app, correo, incorrecto);
      expect(respuesta.status).toBe(400);
      const verificacion = await VerificacionCorreo.findOne({
        where: { correoHmac: crearHmacCorreo(correo) },
      });
      expect(verificacion?.intentosFallidos).toBe(intento);
      expect(verificacion?.invalidadoEn).toBeNull();
    }

    const quinto = await confirmar(app, correo, incorrecto);
    expect(quinto.status).toBe(400);
    const agotada = await VerificacionCorreo.findOne({
      where: { correoHmac: crearHmacCorreo(correo) },
    });
    expect(agotada?.intentosFallidos).toBe(5);
    expect(agotada?.invalidadoEn).not.toBeNull();

    const correcto = await confirmar(app, correo, codigo);
    expect(correcto.status).toBe(400);
    expect((correcto.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
  });

  test('RF-01 CA6: un código vencido responde 400 aunque el valor sea correcto', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const codigo = '123456';
    const ahora = new Date();
    await crearVerificacion({
      correo,
      codigo,
      creadoEn: new Date(ahora.getTime() - 20 * 60 * 1000),
      expiraCodigoEn: new Date(ahora.getTime() - 5 * 60 * 1000),
    });

    const respuesta = await confirmar(app, correo, codigo);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
  });

  test('RF-01 CA6: un comprobante vencido no crea la cuenta', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const comprobante = randomBytes(32).toString('base64url');
    const ahora = new Date();
    await crearVerificacion({
      correo,
      comprobante,
      creadoEn: new Date(ahora.getTime() - 40 * 60 * 1000),
      expiraCodigoEn: new Date(ahora.getTime() - 10 * 60 * 1000),
      verificadoEn: new Date(ahora.getTime() - 20 * 60 * 1000),
      expiraComprobanteEn: new Date(ahora.getTime() - 5 * 60 * 1000),
    });

    const respuesta = await request(app)
      .post('/api/v1/auth/registro')
      .send(crearCuerpoRegistro(correo, comprobante));

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
    expect(await Usuario.count({ where: { correo } })).toBe(0);
  });

  test('RF-01 CA6: un comprobante de otro correo no crea la cuenta ni consume el original', async () => {
    const app = crearApp();
    const correoOriginal = crearCorreo();
    const otroCorreo = crearCorreo();
    const comprobante = await verificarCorreo(app, correoOriginal);

    const ajeno = await request(app)
      .post('/api/v1/auth/registro')
      .send(crearCuerpoRegistro(otroCorreo, comprobante));

    expect(ajeno.status).toBe(400);
    expect((ajeno.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
    expect(await Usuario.count({ where: { correo: otroCorreo } })).toBe(0);

    const propio = await request(app)
      .post('/api/v1/auth/registro')
      .send(crearCuerpoRegistro(correoOriginal, comprobante));
    expect(propio.status).toBe(201);
  });

  test('RF-01 CA6: un comprobante usado no crea una segunda cuenta', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const otroCorreo = crearCorreo();
    const comprobante = await verificarCorreo(app, correo);

    const primera = await request(app)
      .post('/api/v1/auth/registro')
      .send(crearCuerpoRegistro(correo, comprobante));
    expect(primera.status).toBe(201);

    const segunda = await request(app)
      .post('/api/v1/auth/registro')
      .send(crearCuerpoRegistro(otroCorreo, comprobante));

    expect(segunda.status).toBe(400);
    expect((segunda.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
    expect(await Usuario.count({ where: { correo: otroCorreo } })).toBe(0);
  });

  test('RF-01 CA6: dos registros concurrentes con el mismo comprobante crean como máximo una cuenta', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const comprobante = await verificarCorreo(app, correo);
    const cuerpo = crearCuerpoRegistro(correo, comprobante);

    const [primera, segunda] = await Promise.all([
      request(app).post('/api/v1/auth/registro').send(cuerpo),
      request(app).post('/api/v1/auth/registro').send(cuerpo),
    ]);

    expect([primera.status, segunda.status].sort()).toEqual([201, 409]);
    expect(await Usuario.count({ where: { correo } })).toBe(1);

    const verificacion = await VerificacionCorreo.findOne({
      where: { correoHmac: crearHmacCorreo(correo) },
    });
    expect(verificacion?.usadoEn).not.toBeNull();
    expect(verificacion?.usuarioId).not.toBeNull();
  });

  test('RF-01 CA6: sin comprobante o con uno inventado no se crea la cuenta', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const sinComprobante = crearCuerpoRegistro(correo);
    delete (sinComprobante as { comprobanteVerificacion?: string }).comprobanteVerificacion;

    const falta = await request(app).post('/api/v1/auth/registro').send(sinComprobante);
    expect(falta.status).toBe(400);
    const errorFalta = (falta.body as CuerpoError).error;
    expect(errorFalta.codigo).toBe('datos_invalidos');
    expect(
      errorFalta.detalles.some((detalle) => detalle.campo === 'comprobanteVerificacion'),
    ).toBe(true);

    const inventado = await request(app)
      .post('/api/v1/auth/registro')
      .send(crearCuerpoRegistro(correo, 'y'.repeat(43)));
    expect(inventado.status).toBe(400);
    expect((inventado.body as CuerpoError).error.codigo).toBe('codigo_invalido_o_vencido');
    expect(await Usuario.count({ where: { correo } })).toBe(0);
  });

  test('RF-01 CA6: el reenvío exige 60 segundos y no envía un segundo código', async () => {
    const app = crearApp();
    const correo = crearCorreo();

    expect((await solicitar(app, correo)).status).toBe(202);
    const segundo = await solicitar(app, correo);

    expect(segundo.status).toBe(429);
    expect((segundo.body as CuerpoError).error.codigo).toBe('limite_solicitudes');
    const reintentar = Number(segundo.headers['retry-after']);
    expect(Number.isFinite(reintentar) && reintentar > 0).toBe(true);
    expect(reintentar).toBeLessThanOrEqual(60);
    expect(enviarCodigoVerificacion).toHaveBeenCalledTimes(1);
  });

  test('RF-01 CA6: el límite por IP es 5 solicitudes por hora', async () => {
    const app = crearApp();
    for (let intento = 0; intento < 5; intento += 1) {
      expect((await solicitar(app, crearCorreo())).status).toBe(202);
    }

    const sexta = await solicitar(app, crearCorreo());

    expect(sexta.status).toBe(429);
    expect((sexta.body as CuerpoError).error.codigo).toBe('limite_solicitudes');
    expect(Number(sexta.headers['retry-after'])).toBeLessThanOrEqual(3600);
  });

  test('RF-01 CA6: los límites por correo son 1 por minuto y 5 por hora', async () => {
    const appMinuto = express();
    appMinuto.use(express.json());
    appMinuto.post('/prueba', crearLimiteVerificacionCorreo(), (_req, res) => {
      res.status(202).json({ ok: true });
    });

    const correo = crearCorreo();
    expect((await request(appMinuto).post('/prueba').send({ correo })).status).toBe(202);
    const segundo = await request(appMinuto).post('/prueba').send({ correo });
    expect(segundo.status).toBe(429);
    expect(Number(segundo.headers['retry-after'])).toBeLessThanOrEqual(60);

    const appHora = express();
    appHora.use(express.json());
    appHora.post('/prueba', crearLimiteVerificacionCorreoHora(), (_req, res) => {
      res.status(202).json({ ok: true });
    });

    for (let intento = 0; intento < 5; intento += 1) {
      expect((await request(appHora).post('/prueba').send({ correo })).status).toBe(202);
    }
    const sexto = await request(appHora).post('/prueba').send({ correo });
    expect(sexto.status).toBe(429);
    expect(Number(sexto.headers['retry-after'])).toBeLessThanOrEqual(3600);
  });

  test('RF-01 CA6: el código solo confirma el correo al que fue ligado', async () => {
    const app = crearApp();
    const correo = crearCorreo();
    const otroCorreo = crearCorreo();
    const codigo = await solicitarConCodigo(app, correo);

    const ajeno = await confirmar(app, otroCorreo, codigo);
    expect(ajeno.status).toBe(400);

    const original = await VerificacionCorreo.findOne({
      where: { correoHmac: crearHmacCorreo(correo) },
    });
    expect(original?.intentosFallidos).toBe(0);

    const propio = await confirmar(app, correo, codigo);
    expect(propio.status).toBe(200);
  });

  test('RF-01 CA6: las entradas inválidas no llegan a enviar ni confirmar', async () => {
    const app = crearApp();

    const correoInvalido = await solicitar(app, 'no-es-un-correo');
    expect(correoInvalido.status).toBe(400);
    expect((correoInvalido.body as CuerpoError).error.codigo).toBe('datos_invalidos');
    expect(enviarCodigoVerificacion).not.toHaveBeenCalled();

    const codigoInvalido = await confirmar(app, crearCorreo(), '123');
    expect(codigoInvalido.status).toBe(400);
    expect((codigoInvalido.body as CuerpoError).error.codigo).toBe('datos_invalidos');
  });

  test('AM-48: el secreto de verificación no puede coincidir con los secretos JWT', () => {
    const original = process.env.VERIFICACION_CORREO_SECRET;
    try {
      process.env.VERIFICACION_CORREO_SECRET = SECRETO_ACCESO;
      expect(() => obtenerSecretoVerificacionCorreo()).toThrow(
        'VERIFICACION_CORREO_SECRET debe ser diferente de los secretos JWT',
      );
    } finally {
      if (original === undefined) {
        delete process.env.VERIFICACION_CORREO_SECRET;
      } else {
        process.env.VERIFICACION_CORREO_SECRET = original;
      }
    }
  });
});

describe('Rate limit de registro — contrato Incremento A', () => {
  test('RF-01: el límite de registro por IP es 5 por hora', async () => {
    const app = express();
    app.use(express.json());
    app.post('/prueba', crearLimiteRegistro(), (_req, res) => {
      res.status(201).json({ ok: true });
    });

    for (let intento = 0; intento < 5; intento += 1) {
      expect((await request(app).post('/prueba').send({})).status).toBe(201);
    }
    const sexto = await request(app).post('/prueba').send({});
    expect(sexto.status).toBe(429);
    expect(Number(sexto.headers['retry-after'])).toBeLessThanOrEqual(3600);
  });
});
