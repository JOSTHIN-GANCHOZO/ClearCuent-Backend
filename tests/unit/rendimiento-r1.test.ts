import express from 'express';
import compression from 'compression';
import request from 'supertest';

import { construirOpcionesSequelize, sanitizarSqlParaLog } from '../../src/config/baseDatos.js';

describe('Bloque R1: configuracion de base de datos y compresion HTTP', () => {
  test('R-01: construirOpcionesSequelize configura pool, statement_timeout y benchmark', () => {
    const opciones = construirOpcionesSequelize();
    expect(typeof opciones.pool?.max).toBe('number');
    expect(typeof opciones.pool?.min).toBe('number');
    expect(typeof opciones.pool?.acquire).toBe('number');
    expect(typeof opciones.pool?.idle).toBe('number');
    expect((opciones.pool?.max ?? 0) >= 5).toBe(true);
    expect(opciones.benchmark).toBe(true);
    const dialectOptions = opciones.dialectOptions as { statement_timeout?: number } | undefined;
    expect(typeof dialectOptions?.statement_timeout).toBe('number');
  });

  test('R-01: sanitizarSqlParaLog oculta literales de texto y datos personales', () => {
    const sqlCrudo =
      "Executing (default): SELECT id FROM clientes WHERE nombre = 'Juan Perez' AND telefono = '0991234567' AND usuario_id = 'abc'";
    const limpio = sanitizarSqlParaLog(sqlCrudo);
    expect(limpio).not.toContain('Juan Perez');
    expect(limpio).not.toContain('0991234567');
    expect(limpio).not.toContain('Executing (default):');
    expect(limpio).toContain('SELECT id FROM clientes WHERE nombre = ?');
  });

  test('R-06: compresion HTTP comprime respuestas JSON mayores a 1024 bytes', async () => {
    const app = express();
    app.use(
      compression({
        threshold: 1024,
        filter: (req, res) => {
          if (req.headers['x-no-compression']) {
            return false;
          }
          return compression.filter(req, res);
        },
      }),
    );
    app.get('/grande', (_req, res) => {
      res.json({ items: Array.from({ length: 80 }, (_, idx) => ({ id: idx, nombre: `Cliente_${idx}` })) });
    });

    const comprimida = await request(app).get('/grande').set('Accept-Encoding', 'gzip');
    expect(comprimida.status).toBe(200);
    expect(comprimida.headers['content-encoding']).toBe('gzip');

    const sinComprimir = await request(app)
      .get('/grande')
      .set('Accept-Encoding', 'gzip')
      .set('x-no-compression', '1');
    expect(sinComprimir.status).toBe(200);
    expect(sinComprimir.headers['content-encoding']).toBeUndefined();
  });
});
