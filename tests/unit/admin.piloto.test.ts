import { calcularMetricasPiloto } from '../../src/services/admin.service.js';

describe('T-03 — Métricas agregadas del piloto para ADMIN', () => {
  test('Prueba de referencia B.1: 4 comerciantes (1 prueba excluido, 1 con 2 ventas D7, 1 solo login, 1 abono D7 sync D9) -> D7 = 2/3 (66,7%) y D30 sin datos', () => {
    // Fecha de corte: 2026-12-28T15:00:00Z (10:00 en America/Guayaquil).
    // Cohorte registrada el 2026-12-20 (hace 8 días: D7 = 2026-12-27 ya cerró; D30 = 2027-01-19 aún no cierra).
    const ahora = new Date('2026-12-28T15:00:00.000Z');
    const registroCohorte = new Date('2026-12-20T16:00:00.000Z'); // 2026-12-20 11:00 Guayaquil

    const comerciantes = [
      { id: 'c-prueba', esCuentaPrueba: true, creadoEn: registroCohorte },
      { id: 'c-ventas', esCuentaPrueba: false, creadoEn: registroCohorte },
      { id: 'c-login', esCuentaPrueba: false, creadoEn: registroCohorte },
      { id: 'c-abono', esCuentaPrueba: false, creadoEn: registroCohorte },
    ];

    const operaciones = [
      // Cuenta de prueba: debe quedar excluida incluso si vendió en D7.
      { usuarioId: 'c-prueba', fecha: '2026-12-27', esVenta: true },
      // c-ventas: 2 ventas válidas en D7 (2026-12-27) -> deduplicado cuenta 1 vez.
      { usuarioId: 'c-ventas', fecha: '2026-12-27', esVenta: true },
      { usuarioId: 'c-ventas', fecha: '2026-12-27', esVenta: true },
      // c-login: sin operaciones válidas.
      // c-abono: abono independiente en D7 (aunque sincronizado en D9, su fecha comercial es 2026-12-27).
      { usuarioId: 'c-abono', fecha: '2026-12-27', esVenta: false },
    ];

    const res = calcularMetricasPiloto(comerciantes, operaciones, ahora);

    expect(res.totalComerciantesValidos).toBe(3);
    expect(res.cuentasPruebaExcluidas).toBe(1);
    expect(res.activos7d).toBe(2);
    expect(res.activos30d).toBe(2);
    expect(res.primeraVenta).toEqual({ conVenta: 1, total: 3, porcentaje: 33.3 });
    expect(res.retencionD7).toEqual({
      dia: 7,
      elegibles: 3,
      activos: 2,
      porcentaje: 66.7,
      sinDatosSuficientes: false,
    });
    expect(res.retencionD30).toEqual({
      dia: 30,
      elegibles: 0,
      activos: 0,
      porcentaje: null,
      sinDatosSuficientes: true,
    });
    expect(res.canal.etiqueta).toBe('Sin atribuir');
  });

  test('Cohorte elegible sin retornos muestra 0% y no "sin datos suficientes"', () => {
    const ahora = new Date('2026-12-28T15:00:00.000Z');
    const registro = new Date('2026-12-10T15:00:00.000Z');
    const res = calcularMetricasPiloto([{ id: 'c1', esCuentaPrueba: false, creadoEn: registro }], [], ahora);

    expect(res.retencionD7).toEqual({
      dia: 7,
      elegibles: 1,
      activos: 0,
      porcentaje: 0,
      sinDatosSuficientes: false,
    });
  });

  test('P0 / RF-60: retencionD30 con fecha fija calcula cohorte elegible positiva conocida', () => {
    const ahora = new Date('2026-12-30T15:00:00.000Z');
    const hace40Dias = new Date('2026-11-20T15:00:00.000Z');
    const hace10Dias = new Date('2026-12-20T15:00:00.000Z');
    const res = calcularMetricasPiloto(
      [
        { id: 'c1', esCuentaPrueba: false, creadoEn: hace40Dias },
        { id: 'c2', esCuentaPrueba: false, creadoEn: hace40Dias },
        { id: 'c3', esCuentaPrueba: false, creadoEn: hace10Dias },
      ],
      [{ usuarioId: 'c1', fecha: '2026-12-20', esVenta: true }],
      ahora,
    );

    expect(res.retencionD30).toEqual({
      dia: 30,
      elegibles: 2,
      activos: 1,
      porcentaje: 50,
      sinDatosSuficientes: false,
    });
  });
});
