import { randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import { Op } from 'sequelize';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  AuditoriaEvento,
  Cliente,
  ControlOperacion,
  Cuota,
  Dispositivo,
  Sesion,
  Usuario,
  Venta,
} from '../../src/models/index.js';

const PREFIJO = 'p2-cierre-jest-';
const CLAVE = 'ClaveValida1!';

describe('Cierre P2 — P2-02 (rotación + respuesta perdida) y P1.3 (SP-08/SP-10)', () => {
  const baseDatos = obtenerBaseDatos();
  const usuarios = new Set<string>();
  const prevEnv = {
    node: process.env.NODE_ENV,
    access: process.env.JWT_ACCESS_SECRET,
    refresh: process.env.JWT_REFRESH_SECRET,
    cursor: process.env.SYNC_CURSOR_SECRET,
  };

  async function crearCuentaConVenta(correoSuffix: string) {
    const app = crearApp();
    const ahora = new Date();
    const usuario = await Usuario.create({
      id: randomUUID(),
      nombre: `Comerciante ${correoSuffix}`,
      negocio: `Negocio ${correoSuffix}`,
      correo: `${PREFIJO}${correoSuffix}-${randomUUID().slice(0, 8)}@example.com`,
      hashContrasena: await argon2.hash(CLAVE),
      rol: 'MERCHANT',
      zonaHoraria: 'America/Guayaquil',
      politicaAceptadaEn: ahora,
      terminosAceptadosEn: ahora,
      mayoriaEdadDeclaradaEn: ahora,
    });
    usuarios.add(usuario.id);

    const dispId = randomUUID();
    await Dispositivo.create({ id: dispId, usuarioId: usuario.id });
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ correo: usuario.correo, contrasena: CLAVE, dispositivoId: dispId });
    expect(loginRes.status).toBe(200);
    const sesion = (
      loginRes.body as {
        datos: { sesion: { tokenAcceso: string; tokenRenovacion: string; dispositivoId: string } };
      }
    ).datos.sesion;

    const clienteId = randomUUID();
    await Cliente.create({
      id: clienteId,
      usuarioId: usuario.id,
      nombre: `Cliente ${correoSuffix}`,
      telefono: `+59399${Math.floor(1000000 + Math.random() * 8999999)}`,
    });

    const ventaId = randomUUID();
    const opVentaId = randomUUID();
    const pushVenta = await request(app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${sesion.tokenAcceso}`)
      .send({
        version_contrato: 1,
        dispositivo_id: dispId,
        operaciones: [
          {
            id_operacion: opVentaId,
            tipo: 'venta.crear',
            entidad_id: ventaId,
            creado_en: ahora.toISOString(),
            datos: {
              modalidad: 'credito',
              fecha: '2026-12-20',
              cliente_id: clienteId,
              items: [
                {
                  id: randomUUID(),
                  concepto: 'Producto P2',
                  cantidad: 1,
                  precio_unitario: 10000,
                },
              ],
              total: 10000,
              numero_cuotas: 2,
              frecuencia: 'mensual',
              fecha_primera_cuota: '2027-01-20',
              cuotas: [
                { id: randomUUID(), numero: 1, fecha_vencimiento: '2027-01-20', monto: 5000 },
                { id: randomUUID(), numero: 2, fecha_vencimiento: '2027-02-20', monto: 5000 },
              ],
            },
          },
        ],
      });
    expect(pushVenta.status).toBe(200);
    return { app, usuario, dispId, sesion, clienteId, ventaId };
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = 'A'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'B'.repeat(32);
    process.env.SYNC_CURSOR_SECRET = 'C'.repeat(32);
    await baseDatos.authenticate();
  });

  afterEach(async () => {
    const ids = [...usuarios];
    if (ids.length > 0) {
      await AuditoriaEvento.destroy({ where: { actorId: { [Op.in]: ids } } });
      await Usuario.destroy({ where: { id: { [Op.in]: ids } } });
      usuarios.clear();
    }
  });

  afterAll(async () => {
    process.env.NODE_ENV = prevEnv.node;
    process.env.JWT_ACCESS_SECRET = prevEnv.access;
    process.env.JWT_REFRESH_SECRET = prevEnv.refresh;
    process.env.SYNC_CURSOR_SECRET = prevEnv.cursor;
    await baseDatos.close();
  });

  test('P2-02: rotación con respuesta perdida revoca familia, exige reautenticación y al sincronizar el abono de $20 deja saldo $80 sin tocar la otra cuenta', async () => {
    const cuentaA = await crearCuentaConVenta('cuenta-a');
    const cuentaB = await crearCuentaConVenta('cuenta-b');

    // 1) Servidor confirma rotación, pero la app "pierde" la respuesta / reinicia antes de guardar el nuevo par.
    const rotacion = await request(cuentaA.app)
      .post('/api/v1/auth/renovar')
      .set('Authorization', `Bearer ${cuentaA.sesion.tokenRenovacion}`);
    expect(rotacion.status).toBe(200);

    // 2) Al reconectar, la app reintenta con el refresh anterior -> el servidor detecta reutilización y revoca la familia.
    const reintentoPerdido = await request(cuentaA.app)
      .post('/api/v1/auth/renovar')
      .set('Authorization', `Bearer ${cuentaA.sesion.tokenRenovacion}`);
    expect(reintentoPerdido.status).toBe(401);
    expect((reintentoPerdido.body as { error: { codigo: string } }).error.codigo).toBe('sesion_revocada');

    const sesionesA = await Sesion.findAll({ where: { usuarioId: cuentaA.usuario.id } });
    expect(sesionesA.every((s) => s.revocadaEn !== null)).toBe(true);

    // 3) Reautenticación segura del mismo dispositivo tras /sesion-revocada.
    const relogin = await request(cuentaA.app)
      .post('/api/v1/auth/login')
      .send({ correo: cuentaA.usuario.correo, contrasena: CLAVE, dispositivoId: cuentaA.dispId });
    expect(relogin.status).toBe(200);
    const nuevoAccess = (relogin.body as { datos: { sesion: { tokenAcceso: string } } }).datos.sesion
      .tokenAcceso;

    // 4) La cola local conservó el único abono pendiente de $20 (2000 centavos) y lo sincroniza (y reintenta idempotente).
    const opAbonoId = randomUUID();
    const abonoId = randomUUID();
    const payloadAbono = {
      version_contrato: 1,
      dispositivo_id: cuentaA.dispId,
      operaciones: [
        {
          id_operacion: opAbonoId,
          tipo: 'abono.crear',
          entidad_id: abonoId,
          creado_en: new Date().toISOString(),
          datos: {
            venta_id: cuentaA.ventaId,
            monto: 2000,
            fecha: '2026-12-21',
            metodo_pago: 'efectivo',
          },
        },
      ],
    };
    const push1 = await request(cuentaA.app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${nuevoAccess}`)
      .send(payloadAbono);
    const push2 = await request(cuentaA.app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${nuevoAccess}`)
      .send(payloadAbono);

    expect(push1.status).toBe(200);
    expect(push2.status).toBe(200);
    expect(await Abono.count({ where: { ventaId: cuentaA.ventaId, estado: 'vigente' } })).toBe(1);

    const cuotasA = await Cuota.findAll({
      where: { ventaId: cuentaA.ventaId },
      order: [['numero', 'ASC']],
    });
    const saldoA = cuotasA.reduce((s, c) => s + (Number(c.monto) - Number(c.montoPagado)), 0);
    expect(saldoA).toBe(8000);
    expect(Number(cuotasA[0]?.montoPagado)).toBe(2000);
    expect(Number(cuotasA[1]?.montoPagado)).toBe(0);

    // 5) Cuenta B permanece completamente intacta (saldo $100, 0 abonos).
    const cuotasB = await Cuota.findAll({ where: { ventaId: cuentaB.ventaId } });
    const saldoB = cuotasB.reduce((s, c) => s + (Number(c.monto) - Number(c.montoPagado)), 0);
    expect(saldoB).toBe(10000);
    expect(await Abono.count({ where: { ventaId: cuentaB.ventaId } })).toBe(0);
  });

  test('SP-08 y SP-10: anulación de sobrepago recalcula saldo/excedente y concurrencia real mantiene C-01 independiente', async () => {
    const cuenta = await crearCuentaConVenta('sp08-sp10');

    // Concurrencia real de dos abonos de $60 sobre saldo $100: el total pagado es $120 -> $20 de excedente y revisar=true.
    const op1 = randomUUID();
    const abono1Id = randomUUID();
    const op2 = randomUUID();
    const abono2Id = randomUUID();

    const [p1, p2] = await Promise.all([
      request(cuenta.app)
        .post('/api/v1/sync/push')
        .set('Authorization', `Bearer ${cuenta.sesion.tokenAcceso}`)
        .send({
          version_contrato: 1,
          dispositivo_id: cuenta.dispId,
          operaciones: [
            {
              id_operacion: op1,
              tipo: 'abono.crear',
              entidad_id: abono1Id,
              creado_en: new Date().toISOString(),
              datos: { venta_id: cuenta.ventaId, monto: 6000, fecha: '2026-12-21', metodo_pago: 'efectivo' },
            },
          ],
        }),
      request(cuenta.app)
        .post('/api/v1/sync/push')
        .set('Authorization', `Bearer ${cuenta.sesion.tokenAcceso}`)
        .send({
          version_contrato: 1,
          dispositivo_id: cuenta.dispId,
          operaciones: [
            {
              id_operacion: op2,
              tipo: 'abono.crear',
              entidad_id: abono2Id,
              creado_en: new Date().toISOString(),
              datos: { venta_id: cuenta.ventaId, monto: 6000, fecha: '2026-12-21', metodo_pago: 'transferencia' },
            },
          ],
        }),
    ]);

    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);

    const ventaDespues = await Venta.findByPk(cuenta.ventaId);
    expect(ventaDespues?.revisar).toBe(true);

    // SP-10: revisar=true por sobrepago NO altera ni bloquea C-01 (sigue movil_activo).
    const control = await ControlOperacion.findOne({ where: { usuarioId: cuenta.usuario.id } });
    expect(control?.estado ?? 'movil_activo').toBe('movil_activo');

    // SP-08: anular el segundo abono ($60) recalcula cuotas y deja saldo $40 (4000) con revisar=false.
    const abonoExcedente = await Abono.findOne({
      where: { ventaId: cuenta.ventaId, revisar: true },
    });
    expect(abonoExcedente).not.toBeNull();
    const anulacion = await request(cuenta.app)
      .post('/api/v1/sync/push')
      .set('Authorization', `Bearer ${cuenta.sesion.tokenAcceso}`)
      .send({
        version_contrato: 1,
        dispositivo_id: cuenta.dispId,
        operaciones: [
          {
            id_operacion: randomUUID(),
            tipo: 'abono.anular',
            entidad_id: abonoExcedente!.id,
            creado_en: new Date().toISOString(),
            datos: { motivo: 'Corrección de sobrepago SP-08' },
          },
        ],
      });
    expect(anulacion.status).toBe(200);

    const cuotasFinal = await Cuota.findAll({
      where: { ventaId: cuenta.ventaId },
      order: [['numero', 'ASC']],
    });
    const saldoFinal = cuotasFinal.reduce((s, c) => s + (Number(c.monto) - Number(c.montoPagado)), 0);
    expect(saldoFinal).toBe(4000);
    const ventaFinal = await Venta.findByPk(cuenta.ventaId);
    expect(ventaFinal?.revisar).toBe(false);
  });
});
