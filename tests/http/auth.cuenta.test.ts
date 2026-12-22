import { randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import argon2 from 'argon2';
import request from 'supertest';

import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  Cliente,
  Producto,
  Sesion,
  Usuario,
  Venta,
} from '../../src/models/index.js';

const PREFIJO_CORREO = 'rf55-cuenta-jest-';
const CONTRASENA = 'ClaveValida1!';
const SECRETO_ACCESO = 'C'.repeat(32);
const SECRETO_RENOVACION = 'D'.repeat(32);
const SECRETO_VERIFICACION = 'E'.repeat(32);
const correosSinteticos = new Set<string>();

const enviarConfirmacionEliminacionCuenta = jest.fn<(correo: string) => Promise<void>>();
const eliminarObjetoR2 = jest.fn<(clave: string | null | undefined) => Promise<void>>();

jest.unstable_mockModule('../../src/services/correo.service.js', () => ({
  enviarCodigoVerificacion: jest.fn(),
  enviarCodigoRecuperacion: jest.fn(),
  enviarConfirmacionEliminacionCuenta,
}));

const almacenamientoActual = await import('../../src/services/almacenamientoR2.service.js');
jest.unstable_mockModule('../../src/services/almacenamientoR2.service.js', () => ({
  ...almacenamientoActual,
  eliminarObjetoR2,
}));

const { crearApp } = await import('../../src/app.js');

const crearCorreo = (): string => {
  const correo = `${PREFIJO_CORREO}${randomUUID()}@example.com`;
  correosSinteticos.add(correo);
  return correo;
};

describe('DELETE /api/v1/auth/cuenta (RF-55)', () => {
  const app = crearApp();
  let baseDatos: ReturnType<typeof obtenerBaseDatos>;

  beforeAll(async () => {
    process.env.JWT_ACCESO_SECRETO = SECRETO_ACCESO;
    process.env.JWT_RENOVACION_SECRETO = SECRETO_RENOVACION;
    process.env.VERIFICACION_CORREO_SECRETO = SECRETO_VERIFICACION;
    baseDatos = obtenerBaseDatos();
    await baseDatos.authenticate();
  });

  beforeEach(() => {
    enviarConfirmacionEliminacionCuenta.mockReset().mockResolvedValue(undefined);
    eliminarObjetoR2.mockReset().mockResolvedValue(undefined);
  });

  afterAll(async () => {
    const correos = [...correosSinteticos];
    if (correos.length > 0) {
      await Usuario.destroy({ where: { correo: correos } });
    }
    await baseDatos.close();
  });

  async function crearUsuarioConDatos(): Promise<{
    usuarioId: string;
    correo: string;
    tokenAcceso: string;
  }> {
    const correo = crearCorreo();
    const usuarioId = randomUUID();
    const hashContrasena = await argon2.hash(CONTRASENA, { type: argon2.argon2id });
    const ahora = new Date();
    await Usuario.create({
      id: usuarioId,
      nombre: 'Usuario Prueba',
      negocio: 'Tienda Prueba',
      correo,
      hashContrasena,
      rol: 'MERCHANT',
      zonaHoraria: 'America/Guayaquil',
      politicaAceptadaEn: ahora,
      terminosAceptadosEn: ahora,
      mayoriaEdadDeclaradaEn: ahora,
      creadoEn: ahora,
      actualizadoEn: ahora,
    });

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ correo, contrasena: CONTRASENA, dispositivoId: randomUUID() })
      .expect(200);

    const cuerpoLogin = loginRes.body as { datos: { sesion: { tokenAcceso: string } } };
    const tokenAcceso = cuerpoLogin.datos.sesion.tokenAcceso;

    const clienteId = randomUUID();
    await Cliente.create({
      id: clienteId,
      usuarioId,
      nombre: 'Cliente Prueba',
      telefono: '0990000001',
      creadoEn: ahora,
      actualizadoEn: ahora,
    });

    await Producto.create({
      id: randomUUID(),
      usuarioId,
      nombre: 'Producto Foto',
      precio: 500,
      activo: true,
      imagenClave: `productos/${usuarioId}/prod.webp`,
      imagenUrl: '/uploads/productos/prod.webp',
      creadoEn: ahora,
      actualizadoEn: ahora,
    });

    const ventaId = randomUUID();
    await Venta.create({
      id: ventaId,
      usuarioId,
      clienteId,
      modalidad: 'contado',
      total: 500,
      fecha: '2026-12-18',
      estado: 'pagada',
      revisar: false,
      creadoEn: ahora,
      actualizadoEn: ahora,
    });

    await Abono.create({
      id: randomUUID(),
      usuarioId,
      ventaId,
      monto: 500,
      fecha: '2026-12-18',
      metodoPago: 'transferencia',
      tipo: 'contado',
      revisar: false,
      estado: 'vigente',
      comprobanteImagenClave: `comprobantes/${usuarioId}/comp.webp`,
      comprobanteImagenUrl: '/uploads/comprobantes/comp.webp',
      creadoEn: ahora,
      actualizadoEn: ahora,
    });

    return { usuarioId, correo, tokenAcceso };
  }

  it('rechaza eliminar cuenta con contraseña incorrecta (401) y conserva los datos', async () => {
    const { usuarioId, tokenAcceso } = await crearUsuarioConDatos();

    const res = await request(app)
      .delete('/api/v1/auth/cuenta')
      .set('Authorization', `Bearer ${tokenAcceso}`)
      .send({ contrasena: 'Incorrecta1!' });

    expect(res.status).toBe(401);
    const usuario = await Usuario.findByPk(usuarioId);
    expect(usuario).not.toBeNull();
    expect(enviarConfirmacionEliminacionCuenta).not.toHaveBeenCalled();
    expect(eliminarObjetoR2).not.toHaveBeenCalled();
  });

  it('elimina cuenta, datos en cascada, fotos de productos/comprobantes y envía correo (204)', async () => {
    const { usuarioId, correo, tokenAcceso } = await crearUsuarioConDatos();

    const res = await request(app)
      .delete('/api/v1/auth/cuenta')
      .set('Authorization', `Bearer ${tokenAcceso}`)
      .send({ contrasena: CONTRASENA });

    expect(res.status).toBe(204);

    // Esperar microtask de limpieza no bloqueante
    await new Promise((r) => setTimeout(r, 20));

    expect(await Usuario.findByPk(usuarioId)).toBeNull();
    expect(await Sesion.count({ where: { usuarioId } })).toBe(0);
    expect(await Cliente.count({ where: { usuarioId } })).toBe(0);
    expect(await Producto.count({ where: { usuarioId } })).toBe(0);
    expect(await Venta.count({ where: { usuarioId } })).toBe(0);
    expect(await Abono.count({ where: { usuarioId } })).toBe(0);

    expect(eliminarObjetoR2).toHaveBeenCalledWith(`productos/${usuarioId}/prod.webp`);
    expect(eliminarObjetoR2).toHaveBeenCalledWith(`comprobantes/${usuarioId}/comp.webp`);
    expect(enviarConfirmacionEliminacionCuenta).toHaveBeenCalledWith(correo);

    // El token anterior deja de funcionar
    const sesionRes = await request(app)
      .get('/api/v1/clientes')
      .set('Authorization', `Bearer ${tokenAcceso}`);
    expect(sesionRes.status).toBe(401);

    // RF-55 CA4: el correo puede volver a registrarse como cuenta nueva
    const ahoraReReg = new Date();
    const reReg = await Usuario.create({
      id: randomUUID(),
      nombre: 'Usuario Nuevo',
      negocio: 'Tienda Nueva',
      correo,
      hashContrasena: await argon2.hash(CONTRASENA, { type: argon2.argon2id }),
      rol: 'MERCHANT',
      zonaHoraria: 'America/Guayaquil',
      politicaAceptadaEn: ahoraReReg,
      terminosAceptadosEn: ahoraReReg,
      mayoriaEdadDeclaradaEn: ahoraReReg,
      creadoEn: ahoraReReg,
      actualizadoEn: ahoraReReg,
    });
    expect(reReg.correo).toBe(correo);
  });
});
