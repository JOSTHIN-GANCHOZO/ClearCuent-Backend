import { formatearYmdZona } from '../../src/services/webComercio.service.js';

describe('T-02 — Fecha comercial por zona horaria en webComercio', () => {
  test('America/Guayaquil (UTC-5): 18:59 y 19:00 locales (00:00 UTC) conservan el mismo día local', () => {
    const guayaquil1859 = new Date('2026-12-28T23:59:00.000Z');
    const guayaquil1900 = new Date('2026-12-29T00:00:00.000Z');

    expect(formatearYmdZona(guayaquil1859, 'America/Guayaquil')).toBe('2026-12-28');
    expect(formatearYmdZona(guayaquil1900, 'America/Guayaquil')).toBe('2026-12-28');
  });

  test('America/Guayaquil: 23:59 local sigue siendo el día actual y 00:00 local cambia al día siguiente', () => {
    const guayaquil2359 = new Date('2026-12-29T04:59:59.000Z');
    const guayaquil0000 = new Date('2026-12-29T05:00:00.000Z');

    expect(formatearYmdZona(guayaquil2359, 'America/Guayaquil')).toBe('2026-12-28');
    expect(formatearYmdZona(guayaquil0000, 'America/Guayaquil')).toBe('2026-12-29');
  });

  test('Otra zona configurada (Europe/Madrid) y fin de mes respetan el calendario local', () => {
    const finDeMesGuayaquil = new Date('2026-02-01T04:30:00.000Z');
    expect(formatearYmdZona(finDeMesGuayaquil, 'America/Guayaquil')).toBe('2026-01-31');
    expect(formatearYmdZona(finDeMesGuayaquil, 'Europe/Madrid')).toBe('2026-02-01');
  });

  test('Zona inválida recurre de forma segura a America/Guayaquil', () => {
    const instante = new Date('2026-12-29T01:00:00.000Z');
    expect(formatearYmdZona(instante, 'Zona/Invalida')).toBe('2026-12-28');
  });
});
