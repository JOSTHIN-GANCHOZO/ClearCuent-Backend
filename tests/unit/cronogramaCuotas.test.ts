import { calcularCronogramaCuotas } from '../../src/utils/cronogramaCuotas.js';

describe('RF-18 cálculo puro de cronograma', () => {
  const base = {
    montoTotal: 10_000,
    numeroCuotas: 1,
    frecuencia: 'semanal' as const,
    fechaPrimeraCuota: '2026-01-01',
  };

  it('RF-18 CA1: distribuye centavos y asigna el residuo a la última cuota', () => {
    const cuotas = calcularCronogramaCuotas({ ...base, montoTotal: 10_000, numeroCuotas: 3 });
    expect(cuotas.map(({ monto }) => monto)).toEqual([3333, 3333, 3334]);
    expect(cuotas.reduce((total, cuota) => total + cuota.monto, 0)).toBe(10_000);
  });

  it('RF-18 CA5: resta el pago inicial antes de dividir', () => {
    const cuotas = calcularCronogramaCuotas({ ...base, pagoInicial: 1000, numeroCuotas: 4 });
    expect(cuotas.map(({ monto }) => monto)).toEqual([2250, 2250, 2250, 2250]);
  });

  it('RF-18 CA2: semanal suma siete días al cruzar mes y año', () => {
    const cuotas = calcularCronogramaCuotas({
      ...base,
      numeroCuotas: 3,
      fechaPrimeraCuota: '2026-12-25',
    });
    expect(cuotas.map(({ fecha }) => fecha)).toEqual(['2026-12-25', '2027-01-01', '2027-01-08']);
  });

  it('RF-18 CA2: quincenal suma quince días exactos', () => {
    const cuotas = calcularCronogramaCuotas({
      ...base,
      numeroCuotas: 3,
      frecuencia: 'quincenal',
      fechaPrimeraCuota: '2026-03-01',
    });
    expect(cuotas.map(({ fecha }) => fecha)).toEqual(['2026-03-01', '2026-03-16', '2026-03-31']);
  });

  it('RF-18 CA3: mensual vuelve al día inicial después de un fin de mes corto', () => {
    const cuotas = calcularCronogramaCuotas({
      ...base,
      numeroCuotas: 3,
      frecuencia: 'mensual',
      fechaPrimeraCuota: '2026-01-31',
    });
    expect(cuotas.map(({ fecha }) => fecha)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('RF-18 CA4: conserva la fecha aun cuando cae domingo', () => {
    const cuotas = calcularCronogramaCuotas({
      ...base,
      numeroCuotas: 2,
      fechaPrimeraCuota: '2026-03-01',
    });
    expect(cuotas.map(({ fecha }) => fecha)).toEqual(['2026-03-01', '2026-03-08']);
  });

  it('RF-18 CA1: cuotas positivas; rechaza financiar menos centavos que cuotas', () => {
    expect(() => calcularCronogramaCuotas({ ...base, montoTotal: 2, numeroCuotas: 3 })).toThrow(
      RangeError,
    );
  });

  it('RF-18 CA1: acepta los límites de 1 y 12 cuotas', () => {
    expect(calcularCronogramaCuotas({ ...base, numeroCuotas: 1 })).toHaveLength(1);
    expect(calcularCronogramaCuotas({ ...base, numeroCuotas: 12 })).toHaveLength(12);
  });

  it('RF-18 CA1: rechaza cantidad de cuotas fuera de 1..12', () => {
    for (const numeroCuotas of [0, 13]) {
      expect(() => calcularCronogramaCuotas({ ...base, numeroCuotas })).toThrow(RangeError);
    }
  });

  it('RF-18 CA5: rechaza monto total o pago inicial inválidos', () => {
    for (const montoTotal of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => calcularCronogramaCuotas({ ...base, montoTotal })).toThrow(RangeError);
    }
    for (const pagoInicial of [-1, 1.5, 10_000]) {
      expect(() => calcularCronogramaCuotas({ ...base, pagoInicial })).toThrow(RangeError);
    }
  });

  it('RF-18 CA2: rechaza frecuencia no admitida', () => {
    expect(() =>
      calcularCronogramaCuotas({ ...base, frecuencia: 'diaria' as 'semanal' }),
    ).toThrow(RangeError);
  });

  it('RF-18 CA2: rechaza fecha inválida y fecha calculada fuera de rango', () => {
    expect(() =>
      calcularCronogramaCuotas({ ...base, fechaPrimeraCuota: '2026-02-30' }),
    ).toThrow(RangeError);
    expect(() =>
      calcularCronogramaCuotas({
        ...base,
        numeroCuotas: 2,
        frecuencia: 'mensual',
        fechaPrimeraCuota: '9999-12-31',
      }),
    ).toThrow(RangeError);
  });
});
