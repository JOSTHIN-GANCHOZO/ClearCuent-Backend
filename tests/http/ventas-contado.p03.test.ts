import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, describe, expect, test } from '@jest/globals';
import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import {
  Abono,
  AbonoCuota,
  Cliente,
  Cuota,
  Dispositivo,
  OperacionSync,
  Sesion,
  Usuario,
  Venta,
  VentaItem,
} from '../../src/models/index.js';
import { crearTokenAcceso } from '../../src/services/tokens.service.js';

type Identidad = { usuarioId: string; dispositivoId: string; token: string };

type Registros = {
  venta: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  cuotas: Array<Record<string, unknown>>;
  abonos: Array<Record<string, unknown>>;
  abonos_cuotas: Array<Record<string, unknown>>;
};

type Resultado = {
  resultado: string;
  resultado_original: string | null;
  codigo: string | null;
  motivo: string | null;
  comprobante_definitivo: string | null;
  revisar: boolean;
  registros: Registros | null;
  diferencias: Array<{
    entidad: string;
    entidad_id: string;
    campos: Array<{ campo: string; valor_local: unknown; valor_servidor: unknown }>;
  }>;
};

type ItemContado = {
  id: string;
  concepto: string;
  cantidad: number;
  precio_unitario: number;
  producto_id?: string;
};

type PagoContado = {
  id: string;
  metodo_pago: string;
  referencia?: string | null;
  foto_comprobante?: unknown;
};

type OperacionContado = {
  id_operacion: string;
  tipo: 'venta.crear';
  entidad_id: string;
  creado_en: string;
  datos: {
    modalidad: 'contado';
    fecha: string;
    items: ItemContado[];
    total: number;
    pago: PagoContado;
    cliente_id?: string | null;
    codigo_provisional?: string;
    [clave: string]: unknown;
  };
};

const usuariosCreados: string[] = [];
const auth = (token: string): string => `Bearer ${token}`;

async function crearIdentidad(): Promise<Identidad> {
  const usuarioId = randomUUID();
  const dispositivoId = randomUUID();
  const sesionId = randomUUID();
  const ahora = new Date();
  await Usuario.create({
    id: usuarioId,
    nombre: 'Persona sintética',
    negocio: 'Negocio sintético',
    correo: `p03-${usuarioId}@example.com`,
    hashContrasena: 'hash-sintetico-no-real',
    rol: 'MERCHANT',
    zonaHoraria: 'America/Guayaquil',
    politicaAceptadaEn: ahora,
    terminosAceptadosEn: ahora,
    mayoriaEdadDeclaradaEn: ahora,
  });
  usuariosCreados.push(usuarioId);
  await Dispositivo.create({ id: dispositivoId, usuarioId });
  await Sesion.create({
    id: sesionId,
    usuarioId,
    dispositivoId,
    hashTokenRenovacion: randomUUID(),
    expiraEn: new Date(ahora.getTime() + 60 * 60 * 1000),
  });
  const acceso = await crearTokenAcceso({ usuarioId, rol: 'MERCHANT', sesionId, dispositivoId, ahora });
  return { usuarioId, dispositivoId, token: acceso.tokenAcceso };
}

async function crearCliente(usuarioId: string): Promise<Cliente> {
  return Cliente.create({
    id: randomUUID(),
    usuarioId,
    nombre: 'Cliente sintético',
    telefono: '+593991234567',
  });
}

// RF-16/contrato §2: contado exige pago {id, metodo_pago}; cliente y referencia opcionales.
const operacionContado = (datosExtra: Record<string, unknown> = {}): OperacionContado => ({
  id_operacion: randomUUID(),
  tipo: 'venta.crear',
  entidad_id: randomUUID(),
  creado_en: '2026-12-05T15:00:00Z',
  datos: {
    modalidad: 'contado',
    fecha: '2026-12-05',
    items: [{ id: randomUUID(), concepto: 'Artículo sintético', cantidad: 1, precio_unitario: 5000 }],
    total: 5000,
    pago: { id: randomUUID(), metodo_pago: 'efectivo' },
    ...datosExtra,
  },
});

type OperacionAbono = {
  id_operacion: string;
  tipo: 'abono.crear';
  entidad_id: string;
  creado_en: string;
  datos: {
    venta_id: string;
    monto: number;
    fecha: string;
    metodo_pago: 'efectivo' | 'transferencia';
  };
};

// RF-22: abono sobre una venta; aquí solo se usa para verificar el rechazo en contado.
const operacionAbono = (ventaId: string, monto: number): OperacionAbono => ({
  id_operacion: randomUUID(),
  tipo: 'abono.crear',
  entidad_id: randomUUID(),
  creado_en: '2026-12-05T16:00:00Z',
  datos: { venta_id: ventaId, monto, fecha: '2026-12-05', metodo_pago: 'efectivo' },
});

async function push(identidad: Identidad, operaciones: Array<OperacionContado | OperacionAbono>) {
  return request(crearApp())
    .post('/api/v1/sync/push')
    .set('Authorization', auth(identidad.token))
    .send({ version_contrato: 1, dispositivo_id: identidad.dispositivoId, operaciones });
}

const resultados = (respuesta: request.Response): Resultado[] =>
  (respuesta.body as { resultados: Resultado[] }).resultados;

const primero = (respuesta: request.Response): Resultado => resultados(respuesta)[0] as Resultado;

describe('P-03 — RF-16 y RF-48: venta al contado por /sync', () => {
  const baseDatos = obtenerBaseDatos();
  const entornoAnterior = {
    node: process.env.NODE_ENV,
    access: process.env.JWT_ACCESS_SECRET,
    refresh: process.env.JWT_REFRESH_SECRET,
    cursor: process.env.SYNC_CURSOR_SECRET,
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET = 'A'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'B'.repeat(32);
    process.env.SYNC_CURSOR_SECRET = 'C'.repeat(32);
    await baseDatos.authenticate();
  });

  afterEach(async () => {
    if (usuariosCreados.length > 0) await Usuario.destroy({ where: { id: usuariosCreados.splice(0) } });
  });

  afterAll(async () => {
    process.env.NODE_ENV = entornoAnterior.node;
    process.env.JWT_ACCESS_SECRET = entornoAnterior.access;
    process.env.JWT_REFRESH_SECRET = entornoAnterior.refresh;
    process.env.SYNC_CURSOR_SECRET = entornoAnterior.cursor;
    await baseDatos.close();
  });

  test('RF-16 CA1/CA2/CA4 y RF-48 CA2: contado efectivo sin cliente_id se rechaza con lote_invalido (D-26)', async () => {
    const identidad = await crearIdentidad();
    const operacion = operacionContado();
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16 CA1/CA2/CA4 y RF-48 CA2: contado efectivo con cliente queda pagada con abono contado', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id });
    const respuesta = await push(identidad, [operacion]);
    const obtenido = primero(respuesta);

    expect(respuesta.status).toBe(200);
    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      resultado_original: null,
      codigo: null,
      motivo: null,
      comprobante_definitivo: '000001',
      revisar: false,
      diferencias: [],
      registros: {
        venta: {
          id: operacion.entidad_id,
          usuario_id: identidad.usuarioId,
          cliente_id: cliente.id,
          modalidad: 'contado',
          total: 5000,
          fecha: '2026-12-05',
          numero_cuotas: null,
          frecuencia: null,
          estado: 'pagada',
          codigo_comprobante: '000001',
          codigo_provisional: null,
        },
        cuotas: [],
        abonos: [
          {
            id: operacion.datos.pago.id,
            venta_id: operacion.entidad_id,
            monto: 5000,
            metodo_pago: 'efectivo',
            referencia: null,
            tipo: 'contado',
            estado: 'vigente',
            codigo_provisional: null,
          },
        ],
        abonos_cuotas: [],
      },
    });
    // La forma de `registros` es exacta por tipo (contrato §2, tabla de unión).
    expect(Object.keys(obtenido.registros ?? {}).sort()).toEqual([
      'abonos',
      'abonos_cuotas',
      'cuotas',
      'items',
      'venta',
    ]);
    expect(obtenido.registros?.items).toHaveLength(1);

    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(1);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(1);
    expect(await Abono.count({ where: { ventaId: operacion.entidad_id } })).toBe(1);
    expect(await Cuota.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
    expect(await AbonoCuota.count({ where: { abonoId: operacion.datos.pago.id } })).toBe(0);
  });

  test('RF-16 CA2: contado con cliente propio conserva el cliente_id', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      registros: { venta: { cliente_id: cliente.id, estado: 'pagada' } },
    });
    expect((await Venta.findByPk(operacion.entidad_id))?.clienteId).toBe(cliente.id);
  });

  test('RF-16 CA2 y RF-05: cliente ajeno recibe la misma respuesta recuperable sin revelar datos', async () => {
    const identidad = await crearIdentidad();
    const ajena = await crearIdentidad();
    const clienteAjeno = await crearCliente(ajena.usuarioId);
    const operacion = operacionContado({ cliente_id: clienteAjeno.id });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({
      resultado: 'reintentar',
      codigo: 'dependencia_pendiente',
      registros: null,
    });
    expect(JSON.stringify(obtenido)).not.toContain(ajena.usuarioId);
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16 CA2 y RF-05: cliente inexistente recibe la misma respuesta recuperable sin revelar datos', async () => {
    const identidad = await crearIdentidad();
    const operacion = operacionContado({ cliente_id: randomUUID() });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({
      resultado: 'reintentar',
      codigo: 'dependencia_pendiente',
      registros: null,
    });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16 CA3/CA5: transferencia con referencia conserva la referencia en el abono', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      pago: { id: randomUUID(), metodo_pago: 'transferencia', referencia: 'TRX-ABC-123' },
    });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      registros: {
        abonos: [
          {
            id: operacion.datos.pago.id,
            metodo_pago: 'transferencia',
            referencia: 'TRX-ABC-123',
            tipo: 'contado',
          },
        ],
      },
    });
    expect((await Abono.findByPk(operacion.datos.pago.id))?.referencia).toBe('TRX-ABC-123');
  });

  test('RF-16 CA3: transferencia sin referencia se acepta con referencia nula', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      pago: { id: randomUUID(), metodo_pago: 'transferencia' },
    });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      registros: { abonos: [{ metodo_pago: 'transferencia', referencia: null }] },
    });
    expect((await Abono.findByPk(operacion.datos.pago.id))?.referencia).toBeNull();
  });

  test('RF-16 CA3 y AM-12: la foto del comprobante no se admite en este incremento', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      pago: {
        id: randomUUID(),
        metodo_pago: 'transferencia',
        foto_comprobante: 'base64-sintetico',
      },
    });
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  const casosPagoInvalido: Array<[string, (operacion: OperacionContado) => void]> = [
    ['sin método de pago', (operacion) => {
      operacion.datos.pago = { id: randomUUID() } as unknown as PagoContado;
    }],
    ['método de pago inválido', (operacion) => {
      operacion.datos.pago = { id: randomUUID(), metodo_pago: 'tarjeta' };
    }],
    ['sin pago', (operacion) => {
      delete (operacion.datos as { pago?: unknown }).pago;
    }],
  ];

  test.each(casosPagoInvalido)('RF-16 CA1/CA5: rechaza contado %s', async (_caso, preparar) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id });
    preparar(operacion);
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16 CA4 / RF-53: codigo_provisional se conserva y el servidor asigna codigo_comprobante definitivo', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id, codigo_provisional: 'P-000123' });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      comprobante_definitivo: '000001',
      registros: {
        venta: {
          codigo_provisional: 'P-000123',
          codigo_comprobante: '000001',
          estado: 'pagada',
        },
        abonos: [{ tipo: 'contado', codigo_provisional: null, codigo_comprobante: null }],
      },
    });
    expect((await Venta.findByPk(operacion.entidad_id))?.codigoProvisional).toBe('P-000123');
    expect((await Venta.findByPk(operacion.entidad_id))?.codigoComprobante).toBe('000001');
  });

  test('RF-15/RN 5.2.5: el servidor recalcula el total y reporta la diferencia sin perder el recalculado', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      items: [
        { id: randomUUID(), concepto: 'Artículo A', cantidad: 2, precio_unitario: 2000 },
        { id: randomUUID(), concepto: 'Artículo B', cantidad: 1, precio_unitario: 1000 },
      ],
      total: 1,
    });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({
      resultado: 'aceptada',
      registros: { venta: { total: 5000 }, abonos: [{ monto: 5000 }] },
    });
    expect(obtenido.diferencias).toContainEqual({
      entidad: 'venta',
      entidad_id: operacion.entidad_id,
      campos: [{ campo: 'total', valor_local: 1, valor_servidor: 5000 }],
    });
    // BIGINT de PostgreSQL se lee como string; el valor persistido es el recalculado.
    expect(Number((await Venta.findByPk(operacion.entidad_id))?.total)).toBe(5000);
  });

  test.each([
    ['cantidad cero', [{ id: 'ID', concepto: 'X', cantidad: 0, precio_unitario: 1 }]],
    ['precio cero', [{ id: 'ID', concepto: 'X', cantidad: 1, precio_unitario: 0 }]],
  ])('RF-15 CA2/CA3: rechaza %s en ítems al contado', async (_caso, items) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      items: items.map((item) => ({ ...item, id: randomUUID() })),
    });
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test.each([
    // A6 M-2: `cantidad` se acota al INTEGER de PostgreSQL; el desborde de dinero se
    // prueba con cantidad pequeña y `precio_unitario` grande.
    ['multiplicación', [{ id: 'ID', concepto: 'X', cantidad: 2, precio_unitario: Number.MAX_SAFE_INTEGER }]],
    [
      'suma',
      [
        { id: 'ID', concepto: 'X', cantidad: 1, precio_unitario: Number.MAX_SAFE_INTEGER },
        { id: 'ID2', concepto: 'Y', cantidad: 1, precio_unitario: 1 },
      ],
    ],
  ])('RF-15 CA1 y RF-48: rechaza desborde de %s sin persistencia parcial', async (_caso, items) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      items: items.map((item) => ({ ...item, id: randomUUID() })),
      total: 1,
    });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos', registros: null });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
    expect(await Abono.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
  });

  test('RF-15 CA3: una cantidad mayor al INTEGER de PostgreSQL se rechaza en formato', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      items: [{ id: randomUUID(), concepto: 'X', cantidad: 2147483648, precio_unitario: 1 }],
      total: 1,
    });
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
    expect(await Abono.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16 y P-03: ítems con producto_id se rechazan (solo ítems manuales)', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({
      cliente_id: cliente.id,
      items: [
        {
          id: randomUUID(),
          concepto: 'Artículo con producto',
          cantidad: 1,
          precio_unitario: 5000,
          producto_id: randomUUID(),
        },
      ],
    });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos', registros: null });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16: venta al contado sin ítems se rechaza', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id, items: [] });
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16: ids de ítems duplicados se rechazan sin duplicar filas', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const itemId = randomUUID();
    const operacion = operacionContado({
      cliente_id: cliente.id,
      items: [
        { id: itemId, concepto: 'Artículo A', cantidad: 1, precio_unitario: 3000 },
        { id: itemId, concepto: 'Artículo B', cantidad: 1, precio_unitario: 2000 },
      ],
      total: 5000,
    });
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos', registros: null });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(0);
  });

  test.each([
    ['numero_cuotas', 2],
    ['frecuencia', 'mensual'],
    ['fecha_primera_cuota', '2027-01-31'],
    ['cuotas', [{ id: randomUUID(), numero: 1, fecha_vencimiento: '2027-01-31', monto: 5000 }]],
    ['pago_inicial', { id: randomUUID(), monto: 1000, metodo_pago: 'efectivo' }],
  ])('RF-16 y contrato §2: contado rechaza el campo de crédito %s', async (campo, valor) => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id, [campo]: valor });
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test.each(['entidad', 'item', 'pago'] as const)(
    'RF-05/RF-48: colisión del identificador de %s queda rechazada e idempotente sin duplicar',
    async (tipo) => {
      const identidad = await crearIdentidad();
      const cliente = await crearCliente(identidad.usuarioId);
      const inicial = operacionContado({ cliente_id: cliente.id });
      expect(primero(await push(identidad, [inicial])).resultado).toBe('aceptada');

      const itemId = inicial.datos.items[0]?.id;
      if (!itemId) throw new Error('item_no_disponible');
      const pagoId = inicial.datos.pago.id;
      const segunda: OperacionContado =
        tipo === 'entidad'
          ? operacionContado({ cliente_id: cliente.id })
          : tipo === 'item'
            ? operacionContado({
                cliente_id: cliente.id,
                items: [{ id: itemId, concepto: 'Artículo repetido', cantidad: 1, precio_unitario: 5000 }],
              })
            : operacionContado({ cliente_id: cliente.id, pago: { id: pagoId, metodo_pago: 'efectivo' } });
      if (tipo === 'entidad') segunda.entidad_id = inicial.entidad_id;

      const primera = primero(await push(identidad, [segunda]));
      const repetida = primero(await push(identidad, [segunda]));

      expect(primera).toMatchObject({
        resultado: 'rechazada',
        codigo: 'datos_invalidos',
        registros: null,
      });
      expect(repetida).toMatchObject({
        resultado: 'duplicada',
        resultado_original: 'rechazada',
        codigo: 'datos_invalidos',
      });
      expect(await OperacionSync.count({ where: { idOperacion: segunda.id_operacion } })).toBe(1);
      // Solo existe la venta inicial: la colisión no crea filas nuevas.
      expect(await Venta.count({ where: { usuarioId: identidad.usuarioId } })).toBe(1);
      expect(await VentaItem.count({ where: { ventaId: inicial.entidad_id } })).toBe(1);
      expect(await Abono.count({ where: { usuarioId: identidad.usuarioId } })).toBe(1);
    },
  );

  test('RF-05: entidad_id de una venta al contado ajena se rechaza sin revelar propietario', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const ajena = await crearIdentidad();
    const clienteAjeno = await crearCliente(ajena.usuarioId);
    const ventaAjena = operacionContado({ cliente_id: clienteAjeno.id });
    expect(primero(await push(ajena, [ventaAjena])).resultado).toBe('aceptada');

    const operacion = operacionContado({ cliente_id: cliente.id });
    operacion.entidad_id = ventaAjena.entidad_id;
    const obtenido = primero(await push(identidad, [operacion]));

    expect(obtenido).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos', registros: null });
    expect(JSON.stringify(obtenido)).not.toContain(ajena.usuarioId);
    expect(await Venta.count({ where: { id: ventaAjena.entidad_id, usuarioId: ajena.usuarioId } })).toBe(1);
  });

  test('RF-48 CA2: reenviar la misma id_operacion devuelve duplicada y no duplica filas', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id });
    const primera = primero(await push(identidad, [operacion]));
    const repetida = primero(await push(identidad, [operacion]));

    expect(primera.resultado).toBe('aceptada');
    expect(repetida).toMatchObject({
      resultado: 'duplicada',
      resultado_original: 'aceptada',
      codigo: null,
      registros: primera.registros,
    });
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(1);
    expect(await VentaItem.count({ where: { ventaId: operacion.entidad_id } })).toBe(1);
    expect(await Abono.count({ where: { ventaId: operacion.entidad_id } })).toBe(1);
    expect(await OperacionSync.count({ where: { idOperacion: operacion.id_operacion } })).toBe(1);
  });

  test('RF-16 CA2: cliente_id null explícito se rechaza con lote_invalido (D-26)', async () => {
    const identidad = await crearIdentidad();
    const operacion = operacionContado({ cliente_id: null });
    const respuesta = await push(identidad, [operacion]);

    expect(respuesta.status).toBe(400);
    expect((respuesta.body as { error: { codigo: string } }).error.codigo).toBe('lote_invalido');
    expect(await Venta.count({ where: { id: operacion.entidad_id } })).toBe(0);
  });

  test('RF-16 CA4 y contrato §2: abono.crear sobre venta al contado se rechaza sin alterar venta ni pago', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const venta = operacionContado({ cliente_id: cliente.id });
    expect(primero(await push(identidad, [venta])).resultado).toBe('aceptada');

    const abono = operacionAbono(venta.entidad_id, 1000);
    const obtenido = primero(await push(identidad, [abono]));

    expect(obtenido).toMatchObject({ resultado: 'rechazada', codigo: 'datos_invalidos', registros: null });
    expect(await Abono.count({ where: { id: abono.entidad_id } })).toBe(0);
    expect(await AbonoCuota.count({ where: { abonoId: abono.entidad_id } })).toBe(0);
    // La venta contado y su pago original siguen intactos.
    expect(await Abono.count({ where: { ventaId: venta.entidad_id } })).toBe(1);
    const pagoOriginal = await Abono.findByPk(venta.datos.pago.id);
    expect(pagoOriginal?.tipo).toBe('contado');
    expect(Number(pagoOriginal?.monto)).toBe(5000);
    expect((await Venta.findByPk(venta.entidad_id))?.estado).toBe('pagada');
  });

  test('RF-10 y contrato §3: /sync/cambios serializa la venta contado con crédito nulo, ítems y abono', async () => {
    const identidad = await crearIdentidad();
    const cliente = await crearCliente(identidad.usuarioId);
    const operacion = operacionContado({ cliente_id: cliente.id, codigo_provisional: 'P-000123' });
    expect(primero(await push(identidad, [operacion])).resultado).toBe('aceptada');

    const respuesta = await request(crearApp())
      .get('/api/v1/sync/cambios?version_contrato=1&limite=500')
      .set('Authorization', auth(identidad.token));
    expect(respuesta.status).toBe(200);
    const cambios = (respuesta.body as { cambios: Record<string, Array<Record<string, unknown>>> })
      .cambios;

    const venta = (cambios.ventas ?? []).find(({ id }) => id === operacion.entidad_id);
    expect(venta).toMatchObject({
      id: operacion.entidad_id,
      cliente_id: cliente.id,
      modalidad: 'contado',
      numero_cuotas: null,
      frecuencia: null,
      estado: 'pagada',
      codigo_provisional: 'P-000123',
    });
    expect(Number(venta?.total)).toBe(5000);
    // Forma serializada exacta de `ventas` (contrato §3): sin campos inventados.
    expect(Object.keys(venta ?? {}).sort()).toEqual([
      'actualizado_en',
      'cliente_id',
      'codigo_comprobante',
      'codigo_provisional',
      'creado_en',
      'estado',
      'fecha',
      'frecuencia',
      'id',
      'modalidad',
      'motivo_anulacion',
      'numero_cuotas',
      'revisar',
      'total',
      'usuario_id',
    ]);

    const items = (cambios.items ?? []).filter(({ venta_id }) => venta_id === operacion.entidad_id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ producto_id: null, cantidad: 1, precio_unitario: 5000 });

    const abonos = (cambios.abonos ?? []).filter(({ venta_id }) => venta_id === operacion.entidad_id);
    expect(abonos).toHaveLength(1);
    expect(abonos[0]).toMatchObject({ tipo: 'contado', estado: 'vigente', metodo_pago: 'efectivo' });
    expect(Number(abonos[0]?.monto)).toBe(5000);

    // Una venta contado no publica cuotas ni aplicaciones de abono.
    expect((cambios.cuotas ?? []).filter(({ venta_id }) => venta_id === operacion.entidad_id)).toEqual([]);
    expect(
      (cambios.abonos_cuotas ?? []).filter(({ venta_id }) => venta_id === operacion.entidad_id),
    ).toEqual([]);
  });
});
