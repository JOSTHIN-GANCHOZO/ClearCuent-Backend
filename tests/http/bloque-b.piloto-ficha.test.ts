import { randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import * as OTPAuth from 'otpauth';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  Cliente,
  Cuota,
  SesionWeb,
  Usuario,
  Venta,
} from '../../src/models/index.js';

const PREFIJO = 'bloque-b-http-';
const CONTRASENA = 'ClaveValida1!';
const usuariosCreados = new Set<string>();

const crearCorreo = (tag: string): string => `${PREFIJO}${tag}-${randomUUID()}@example.com`;

const crearUsuario = async (params: {
  rol: 'ADMIN' | 'MERCHANT';
  esCuentaPrueba?: boolean;
  creadoEn?: Date;
  negocio?: string;
}) => {
  const hashContrasena = await argon2.hash(CONTRASENA, { type: argon2.argon2id });
  const ahora = new Date();
  const usuario = await Usuario.create({
    id: randomUUID(),
    nombre: `Usuario ${params.rol}`,
    negocio: params.negocio ?? 'Negocio Prueba',
    correo: crearCorreo(params.rol.toLowerCase()),
    hashContrasena,
    rol: params.rol,
    zonaHoraria: 'America/Guayaquil',
    politicaAceptadaEn: ahora,
    terminosAceptadosEn: ahora,
    mayoriaEdadDeclaradaEn: ahora,
    esCuentaPrueba: Boolean(params.esCuentaPrueba),
    ...(params.creadoEn ? { creadoEn: params.creadoEn } : {}),
  });
  usuariosCreados.add(usuario.id);
  return usuario;
};

const iniciarSesionWeb = async (
  app: ReturnType<typeof crearApp>,
  correo: string,
): Promise<{ agent: request.Agent; csrf: string }> => {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/v1/web/auth/csrf');
  const csrf = (csrfRes.body as { tokenCsrf: string }).tokenCsrf;
  const loginRes = await agent
    .post('/api/v1/web/auth/login')
    .set('x-csrf-token', csrf)
    .send({ correo, contrasena: CONTRASENA });
  expect(loginRes.status).toBe(200);
  const bodyLogin = loginRes.body as {
    requiere2fa?: boolean;
    desafioToken?: string;
  };
  if (bodyLogin.requiere2fa && bodyLogin.desafioToken) {
    const prep = await agent
      .post('/api/v1/web/auth/admin/2fa/preparar')
      .send({ desafioToken: bodyLogin.desafioToken });
    const secreto = (prep.body as { secretoManual: string }).secretoManual;
    const codigoTotp = new OTPAuth.TOTP({
      issuer: 'ClearCuent Admin',
      label: correo,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secreto),
    }).generate();
    const conf = await agent
      .post('/api/v1/web/auth/admin/2fa/confirmar')
      .send({ desafioToken: bodyLogin.desafioToken, codigoTotp });
    expect(conf.status).toBe(200);
  }
  const sesionRes = await agent.get('/api/v1/web/auth/sesion');
  const csrfSesion =
    (sesionRes.body as { tokenCsrf?: string }).tokenCsrf ??
    ((await agent.get('/api/v1/web/auth/csrf')).body as { tokenCsrf: string }).tokenCsrf;
  return { agent, csrf: csrfSesion };
};

describe('Bloque B HTTP — /admin/piloto, /web/comercio/clientes/:id y /web/auth/cuenta', () => {
  const app = crearApp();
  let baseDatos: ReturnType<typeof obtenerBaseDatos>;

  beforeAll(async () => {
    process.env.JWT_ACCESO_SECRETO = 'A'.repeat(32);
    process.env.JWT_RENOVACION_SECRETO = 'B'.repeat(32);
    process.env.VERIFICACION_CORREO_SECRETO = 'C'.repeat(32);
    process.env.WEB_ORIGEN_PERMITIDO = 'http://localhost:4200';
    baseDatos = obtenerBaseDatos();
    await baseDatos.authenticate();
  });

  afterEach(async () => {
    if (usuariosCreados.size === 0) return;
    const ids = [...usuariosCreados];
    await SesionWeb.destroy({ where: { usuarioId: ids } });
    await Abono.destroy({ where: { usuarioId: ids }, force: true });
    await Cuota.destroy({ where: { usuarioId: ids }, force: true });
    await Venta.destroy({ where: { usuarioId: ids }, force: true });
    await Cliente.destroy({ where: { usuarioId: ids }, force: true });
    await Usuario.destroy({ where: { id: ids }, force: true });
    usuariosCreados.clear();
  });

  afterAll(async () => {
    await baseDatos.close();
  });

  test('T-03 / T-04: GET /admin/piloto exige ADMIN, excluye cuentas de prueba y ventas anuladas', async () => {
    const admin = await crearUsuario({ rol: 'ADMIN' });
    const hace10Dias = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const comercianteReal = await crearUsuario({
      rol: 'MERCHANT',
      esCuentaPrueba: false,
      creadoEn: hace10Dias,
    });
    const cuentaPrueba = await crearUsuario({
      rol: 'MERCHANT',
      esCuentaPrueba: true,
      creadoEn: hace10Dias,
    });

    const clienteReal = await Cliente.create({
      id: randomUUID(),
      usuarioId: comercianteReal.id,
      nombre: 'Cliente Real',
      telefono: '+593991112233',
    });
    const clientePrueba = await Cliente.create({
      id: randomUUID(),
      usuarioId: cuentaPrueba.id,
      nombre: 'Cliente Interno',
      telefono: '+593991112244',
    });

    // Venta anulada no debe contar; venta vigente sí.
    await Venta.create({
      id: randomUUID(),
      usuarioId: comercianteReal.id,
      clienteId: clienteReal.id,
      modalidad: 'contado',
      total: 1500,
      fecha: new Date().toISOString().slice(0, 10),
      estado: 'anulada',
      motivoAnulacion: 'Error prueba',
    });
    await Venta.create({
      id: randomUUID(),
      usuarioId: comercianteReal.id,
      clienteId: clienteReal.id,
      modalidad: 'credito',
      total: 5000,
      fecha: new Date().toISOString().slice(0, 10),
      numeroCuotas: 2,
      frecuencia: 'mensual',
      estado: 'pendiente',
    });
    await Venta.create({
      id: randomUUID(),
      usuarioId: cuentaPrueba.id,
      clienteId: clientePrueba.id,
      modalidad: 'contado',
      total: 9999,
      fecha: new Date().toISOString().slice(0, 10),
      estado: 'pagada',
    });

    const { agent: agentMerchant } = await iniciarSesionWeb(app, comercianteReal.correo);
    const resForbidden = await agentMerchant.get('/api/v1/admin/piloto');
    expect(resForbidden.status).toBe(403);

    const { agent: agentAdmin } = await iniciarSesionWeb(app, admin.correo);
    const resAdmin = await agentAdmin.get('/api/v1/admin/piloto');
    expect(resAdmin.status).toBe(200);
    const bodyPiloto = resAdmin.body as {
      cuentasPruebaExcluidas: number;
      totalComerciantesValidos: number;
      primeraVenta: { conVenta: number; total: number; porcentaje: number };
      retencionD30: { dia: number; elegibles: number; retenidos: number; sinDatosSuficientes: boolean };
    };
    expect(bodyPiloto.cuentasPruebaExcluidas).toBeGreaterThanOrEqual(1);
    expect(bodyPiloto.totalComerciantesValidos).toBeGreaterThanOrEqual(1);
    expect(bodyPiloto.primeraVenta.conVenta).toBeGreaterThanOrEqual(1);
    expect(bodyPiloto.primeraVenta.total).toBe(bodyPiloto.totalComerciantesValidos);
    expect(bodyPiloto.retencionD30).toMatchObject({
      dia: 30,
      sinDatosSuficientes: bodyPiloto.retencionD30.elegibles === 0,
    });
    expect(resAdmin.body).toHaveProperty('activos7d');
    expect(resAdmin.body).toHaveProperty('activos30d');
    expect(resAdmin.body).toHaveProperty('retencionD7');
    expect(resAdmin.body).toHaveProperty('canal');

    // Compatibilidad con ventas históricas sin cliente_id en consulta web
    await Venta.create({
      id: randomUUID(),
      usuarioId: comercianteReal.id,
      clienteId: null,
      modalidad: 'contado',
      total: 1200,
      fecha: '2026-12-01',
      estado: 'pagada',
    });
    const resVentasHistoricas = await agentMerchant.get('/api/v1/web/comercio/ventas');
    expect(resVentasHistoricas.status).toBe(200);
    const ventasList = (resVentasHistoricas.body as { items?: unknown[]; ventas?: unknown[] });
    expect((ventasList.items ?? ventasList.ventas ?? []).length).toBeGreaterThanOrEqual(2);
  });

  test('T-05 / RF-05: GET /web/comercio/clientes/:id devuelve ficha completa y aisla entre comerciantes', async () => {
    const admin = await crearUsuario({ rol: 'ADMIN' });
    const merchantA = await crearUsuario({ rol: 'MERCHANT', negocio: 'Tienda A' });
    const merchantB = await crearUsuario({ rol: 'MERCHANT', negocio: 'Tienda B' });

    const clienteA = await Cliente.create({
      id: randomUUID(),
      usuarioId: merchantA.id,
      nombre: 'María Homónima',
      telefono: '+593990001122',
      limiteCredito: 10000,
    });
    const ventaA = await Venta.create({
      id: randomUUID(),
      usuarioId: merchantA.id,
      clienteId: clienteA.id,
      modalidad: 'credito',
      total: 6000,
      fecha: '2026-12-20',
      numeroCuotas: 2,
      frecuencia: 'mensual',
      estado: 'pendiente',
      codigoComprobante: '000001',
    });
    await Cuota.create({
      id: randomUUID(),
      usuarioId: merchantA.id,
      ventaId: ventaA.id,
      numero: 1,
      fechaVencimiento: '2026-12-25',
      monto: 3000,
      montoPagado: 1000,
      estado: 'parcial',
    });
    await Abono.create({
      id: randomUUID(),
      usuarioId: merchantA.id,
      ventaId: ventaA.id,
      monto: 1000,
      fecha: '2026-12-21',
      metodoPago: 'efectivo',
      tipo: 'abono',
      estado: 'vigente',
      codigoComprobante: '000002',
    });

    const { agent: agentA, csrf: csrfA } = await iniciarSesionWeb(app, merchantA.correo);
    const { agent: agentB } = await iniciarSesionWeb(app, merchantB.correo);
    const { agent: agentAdmin } = await iniciarSesionWeb(app, admin.correo);

    const resAdmin = await agentAdmin.get(`/api/v1/web/comercio/clientes/${clienteA.id}`);
    expect(resAdmin.status).toBe(403);

    const resAjeno = await agentB.get(`/api/v1/web/comercio/clientes/${clienteA.id}`);
    expect(resAjeno.status).toBe(404);

    const resPropio = await agentA.get(`/api/v1/web/comercio/clientes/${clienteA.id}`);
    expect(resPropio.status).toBe(200);
    expect(resPropio.body).toMatchObject({
      cliente: {
        id: clienteA.id,
        nombre: 'María Homónima',
        limiteCredito: 10000,
      },
      resumen: {
        saldoPendiente: 5000,
        montoVencido: 2000,
        creditoDisponible: 5000,
        creditosActivos: 1,
      },
    });
    const bodyCliente = resPropio.body as {
      creditos: Array<{ cuotas: unknown[] }>;
      historial: unknown[];
    };
    expect(bodyCliente.creditos).toHaveLength(1);
    expect(bodyCliente.creditos[0]?.cuotas).toHaveLength(1);
    expect(bodyCliente.historial).toHaveLength(2);

    // T-11: actualización de perfil y zona horaria en /web/auth/cuenta
    const patchCuenta = await agentA
      .patch('/api/v1/web/auth/cuenta')
      .set('x-csrf-token', csrfA)
      .send({
        nombre: 'Comerciante Actualizado',
        negocio: 'Tienda Renovada',
        zonaHoraria: 'America/Bogota',
      });
    expect(patchCuenta.status).toBe(200);

    const getCuenta = await agentA.get('/api/v1/web/auth/cuenta');
    expect(getCuenta.status).toBe(200);
    const bodyCuenta = getCuenta.body as { usuario: unknown; sesiones: unknown[] };
    expect(bodyCuenta.usuario).toMatchObject({
      nombre: 'Comerciante Actualizado',
      negocio: 'Tienda Renovada',
      zonaHoraria: 'America/Bogota',
    });
    expect(Array.isArray(bodyCuenta.sesiones)).toBe(true);
    expect(bodyCuenta.sesiones.length).toBeGreaterThanOrEqual(1);
  });
});
