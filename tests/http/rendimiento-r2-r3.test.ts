import { createHash, randomUUID } from 'node:crypto';

import request from 'supertest';

import { crearApp } from '../../src/app.js';
import { obtenerBaseDatos } from '../../src/config/baseDatos.js';
import { Abono, Cliente, Cuota, Dispositivo, Producto, Sesion, SesionWeb, Usuario, Venta } from '../../src/models/index.js';
import { subirComprobanteAbonoR2, subirImagenProductoR2 } from '../../src/services/almacenamientoR2.service.js';
import { crearTokenAcceso } from '../../src/services/tokens.service.js';

describe('R1-R3: Clientes web TZ, paginacion 40 paginas y sync cursor', () => {
  const app = crearApp();
  const bd = obtenerBaseDatos();
  const sufijo = randomUUID().slice(0, 8);
  const usuarioAId = randomUUID();
  const usuarioBId = randomUUID();
  let cookieA = '';
  let tokenA = '';

  beforeAll(async () => {
    const ahora = new Date();
    await Usuario.bulkCreate([
      {
        id: usuarioAId,
        nombre: 'Comercio R3 A',
        negocio: 'Tienda R3 A',
        correo: `r3-a-${sufijo}@example.com`,
        hashContrasena: 'hash',
        rol: 'MERCHANT',
        zonaHoraria: 'America/Guayaquil',
        politicaAceptadaEn: ahora,
        terminosAceptadosEn: ahora,
        mayoriaEdadDeclaradaEn: ahora,
      },
      {
        id: usuarioBId,
        nombre: 'Comercio R3 B',
        negocio: 'Tienda R3 B',
        correo: `r3-b-${sufijo}@example.com`,
        hashContrasena: 'hash',
        rol: 'MERCHANT',
        zonaHoraria: 'America/Guayaquil',
        politicaAceptadaEn: ahora,
        terminosAceptadosEn: ahora,
        mayoriaEdadDeclaradaEn: ahora,
      },
    ]);

    const sidA = randomUUID();
    const verifA = randomUUID();
    await SesionWeb.create({
      id: sidA,
      usuarioId: usuarioAId,
      rol: 'MERCHANT',
      hashVerificador: createHash('sha256').update(verifA).digest('hex'),
      hashCsrf: createHash('sha256').update('csrf-r3').digest('hex'),
      creadoEn: ahora,
      expiraEn: new Date(ahora.getTime() + 3600_000),
    });
    cookieA = `cc_web_sid=${sidA}.${verifA}`;

    const devId = randomUUID();
    const sesId = randomUUID();
    await Dispositivo.create({ id: devId, usuarioId: usuarioAId });
    await Sesion.create({
      id: sesId,
      familiaId: randomUUID(),
      usuarioId: usuarioAId,
      dispositivoId: devId,
      hashTokenRenovacion: createHash('sha256').update(randomUUID()).digest('hex'),
      expiraEn: new Date(ahora.getTime() + 86400_000),
    });
    const emitido = await crearTokenAcceso({
      usuarioId: usuarioAId,
      rol: 'MERCHANT',
      sesionId: sesId,
      dispositivoId: devId,
      ahora,
    });
    tokenA = emitido.tokenAcceso;
  });

  afterAll(async () => {
    await Usuario.destroy({ where: { id: [usuarioAId, usuarioBId] } });
    await bd.close();
  });

  test('Clientes web: HTTP 200, zona horaria cerca de medianoche y aislamiento', async () => {
    const cMismoDia = randomUUID();
    const cTarde = randomUUID();
    const cOtro = randomUUID();
    await Cliente.bulkCreate([
      { id: cMismoDia, usuarioId: usuarioAId, nombre: 'Ana Puntual', telefono: '+593991110001' },
      { id: cTarde, usuarioId: usuarioAId, nombre: 'Luis Atrasado', telefono: '+593991110002' },
      { id: cOtro, usuarioId: usuarioBId, nombre: 'Otro Usuario', telefono: '+593991110003' },
    ]);

    const v1 = randomUUID();
    const v2 = randomUUID();
    await Venta.bulkCreate([
      {
        id: v1,
        usuarioId: usuarioAId,
        clienteId: cMismoDia,
        modalidad: 'credito',
        total: 5000,
        fecha: '2026-12-01',
        numeroCuotas: 1,
        frecuencia: 'mensual',
        estado: 'pagada',
      },
      {
        id: v2,
        usuarioId: usuarioAId,
        clienteId: cTarde,
        modalidad: 'credito',
        total: 5000,
        fecha: '2026-12-01',
        numeroCuotas: 1,
        frecuencia: 'mensual',
        estado: 'pagada',
      },
    ]);

    // 2026-12-16T04:30:00Z = 2026-12-15 23:30 en America/Guayaquil (mismo dia -> puntual)
    // 2026-12-16T05:30:00Z = 2026-12-16 00:30 en America/Guayaquil (dia siguiente -> con_atrasos)
    const creadoCuota = new Date('2026-12-01T12:00:00.000Z');
    await Cuota.bulkCreate([
      {
        id: randomUUID(),
        usuarioId: usuarioAId,
        ventaId: v1,
        numero: 1,
        fechaVencimiento: '2026-12-15',
        monto: 5000,
        montoPagado: 5000,
        estado: 'pagada',
        creadoEn: creadoCuota,
        actualizadoEn: new Date('2026-12-16T04:30:00.000Z'),
      },
      {
        id: randomUUID(),
        usuarioId: usuarioAId,
        ventaId: v2,
        numero: 1,
        fechaVencimiento: '2026-12-15',
        monto: 5000,
        montoPagado: 5000,
        estado: 'pagada',
        creadoEn: creadoCuota,
        actualizadoEn: new Date('2026-12-16T05:30:00.000Z'),
      },
    ]);

    const res = await request(app)
      .get('/api/v1/web/comercio/clientes?pagina=1&limite=50')
      .set('Cookie', cookieA);

    expect(res.status).toBe(200);
    const cuerpo = res.body as {
      clientes: Array<{ id: string; comportamientoPago: string }>;
      paginacion: { totalRegistros: number; totalPaginas: number };
    };
    expect(cuerpo.paginacion.totalRegistros).toBe(2);
    expect(cuerpo.clientes.some((c) => c.id === cOtro)).toBe(false);
    expect(cuerpo.clientes.find((c) => c.id === cMismoDia)?.comportamientoPago).toBe('puntual');
    expect(cuerpo.clientes.find((c) => c.id === cTarde)?.comportamientoPago).toBe('con_atrasos');
  });

  test('Productos: recorrer 2.000 productos de 50 en 50 (40 paginas) sin perdidas ni duplicados', async () => {
    const ahora = new Date();
    const lote = Array.from({ length: 2000 }, (_, i) => ({
      id: randomUUID(),
      usuarioId: usuarioAId,
      codigo: `P-${String(i).padStart(4, '0')}`,
      nombre: `Item ${i % 100}`,
      precio: 150,
      activo: true,
      creadoEn: ahora,
      actualizadoEn: ahora,
    }));
    await Producto.bulkCreate(lote);

    const idsVistos = new Set<string>();
    for (let pagina = 1; pagina <= 40; pagina += 1) {
      const res = await request(app)
        .get(`/api/v1/productos?pagina=${pagina}&limite=50`)
        .set('Authorization', `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      const body = res.body as {
        productos: Array<{ id: string }>;
        paginacion: { pagina: number; limite: number; totalRegistros: number; totalPaginas: number };
      };
      expect(body.paginacion.totalRegistros).toBe(2000);
      expect(body.paginacion.totalPaginas).toBe(40);
      expect(body.productos).toHaveLength(50);
      for (const p of body.productos) {
        idsVistos.add(p.id);
      }
    }
    expect(idsVistos.size).toBe(2000);
  });

  test('FASE 1: comprobantes privados requieren sesion, no usan cache publica ni static, y aislan usuarios', async () => {
    const abonoId = randomUUID();
    const ventaId = randomUUID();
    const clienteId = randomUUID();
    await Cliente.create({
      id: clienteId,
      usuarioId: usuarioAId,
      nombre: 'Cliente Comp',
      telefono: '+593991110099',
    });
    await Venta.create({
      id: ventaId,
      usuarioId: usuarioAId,
      clienteId,
      modalidad: 'contado',
      total: 1000,
      fecha: '2026-12-30',
      estado: 'pagada',
    });
    const { clave, url } = await subirComprobanteAbonoR2(
      usuarioAId,
      abonoId,
      'image/jpeg',
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    );
    expect(url).toBe(`/api/v1/abonos/${abonoId}/comprobante-imagen`);
    await Abono.create({
      id: abonoId,
      usuarioId: usuarioAId,
      ventaId,
      monto: 1000,
      fecha: '2026-12-30',
      metodoPago: 'transferencia',
      tipo: 'contado',
      estado: 'vigente',
      comprobanteImagenClave: clave,
      comprobanteImagenUrl: url,
    });

    // Sin autenticacion -> 401
    const sinAuth = await request(app).get(url);
    expect(sinAuth.status).toBe(401);

    // Ruta estatica directa de comprobantes -> 404
    const rutaEstatica = await request(app).get(`/api/v1/uploads/${clave}`);
    expect(rutaEstatica.status).toBe(404);

    // Imagen de producto sigue usando /api/v1/uploads/productos/...
    const prodImg = await subirImagenProductoR2(
      usuarioAId,
      randomUUID(),
      'image/jpeg',
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    );
    expect(prodImg.url.startsWith('/api/v1/uploads/productos/')).toBe(true);

    // Dueno autenticado -> 200 con Cache-Control: private, no-store
    const dueno = await request(app).get(url).set('Authorization', `Bearer ${tokenA}`);
    expect(dueno.status).toBe(200);
    expect(dueno.headers['cache-control']).toBe('private, no-store');

    // Dueno web (cookie) -> 200 con Cache-Control: private, no-store
    const duenoWeb = await request(app).get(url).set('Cookie', cookieA);
    expect(duenoWeb.status).toBe(200);
    expect(duenoWeb.headers['cache-control']).toBe('private, no-store');

    // Otro comerciante -> 404
    const sidB = randomUUID();
    const verifB = randomUUID();
    await SesionWeb.create({
      id: sidB,
      usuarioId: usuarioBId,
      rol: 'MERCHANT',
      hashVerificador: createHash('sha256').update(verifB).digest('hex'),
      hashCsrf: createHash('sha256').update('csrf-b').digest('hex'),
      creadoEn: new Date(),
      expiraEn: new Date(Date.now() + 3600_000),
    });
    const otro = await request(app).get(url).set('Cookie', `cc_web_sid=${sidB}.${verifB}`);
    expect(otro.status).toBe(404);
  });
});
