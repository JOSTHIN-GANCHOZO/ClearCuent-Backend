import { construirDetalleClienteWeb } from '../../src/services/webComercio.service.js';

describe('T-05 — Ficha de cliente en modo consulta web', () => {
  const clienteBase = {
    id: '11111111-1111-4111-8111-111111111111',
    nombre: 'María López',
    telefono: '+593991112222',
    direccion: 'Av. Central',
    notas: 'Paga los viernes',
    recordatoriosActivos: true,
    limiteCredito: 15000,
    actualizadoEn: new Date('2026-12-28T15:00:00.000Z'),
  };

  test('Prueba de referencia B.2: venta $100, inicial $20 y abono $30 -> $50 pendiente; al anular abono -> $80 pendiente', () => {
    const ahora = new Date('2026-12-28T20:00:00.000Z'); // 15:00 Guayaquil
    const venta = {
      id: 'v-100',
      modalidad: 'credito' as const,
      total: 10000,
      fecha: '2026-12-20',
      estado: 'abonada' as const,
      numeroCuotas: 2,
      frecuencia: 'quincenal' as const,
      motivoAnulacion: null,
      revisar: false,
      codigoComprobante: '000001',
      creadoEn: new Date('2026-12-20T15:00:00.000Z'),
    };
    const cuota1 = {
      id: 'q-1',
      ventaId: 'v-100',
      numero: 1,
      fechaVencimiento: '2026-12-28', // vence hoy en Guayaquil -> no está vencida aún
      monto: 4000,
      montoPagado: 3000,
      estado: 'parcial' as const,
      actualizadoEn: new Date('2026-12-22T15:00:00.000Z'),
    };
    const cuota2 = {
      id: 'q-2',
      ventaId: 'v-100',
      numero: 2,
      fechaVencimiento: '2027-01-12',
      monto: 4000,
      montoPagado: 0,
      estado: 'pendiente' as const,
      actualizadoEn: new Date('2026-12-20T15:00:00.000Z'),
    };
    const abonoIni = {
      id: 'a-ini',
      ventaId: 'v-100',
      monto: 2000,
      fecha: '2026-12-20',
      metodoPago: 'efectivo' as const,
      referencia: null,
      tipo: 'pago_inicial' as const,
      estado: 'vigente' as const,
      motivoAnulacion: null,
      revisar: false,
      codigoComprobante: null,
      creadoEn: new Date('2026-12-20T15:00:00.000Z'),
    };
    const abono1 = {
      id: 'a-1',
      ventaId: 'v-100',
      monto: 3000,
      fecha: '2026-12-22',
      metodoPago: 'transferencia' as const,
      referencia: 'TRF-10',
      tipo: 'abono' as const,
      estado: 'vigente' as const,
      motivoAnulacion: null,
      revisar: false,
      codigoComprobante: '000002',
      creadoEn: new Date('2026-12-22T15:00:00.000Z'),
    };

    const detalleConAbono = construirDetalleClienteWeb(
      clienteBase,
      [venta],
      [cuota1, cuota2],
      [abonoIni, abono1],
      'America/Guayaquil',
      ahora,
    );

    expect(detalleConAbono.resumen.saldoPendiente).toBe(5000);
    expect(detalleConAbono.resumen.montoVencido).toBe(0);
    expect(detalleConAbono.resumen.creditoDisponible).toBe(10000);
    expect(detalleConAbono.creditos[0]?.pagado).toBe(5000);
    expect(detalleConAbono.creditos[0]?.cuotas[0]?.estado).toBe('parcial');
    expect(detalleConAbono.historial).toHaveLength(3);

    // Al anular el abono de $30, el saldo pendiente sube a $80 y el abono sigue visible en historial.
    const abonosConAnulado = [
      abonoIni,
      { ...abono1, estado: 'anulado' as const, motivoAnulacion: 'Error de dígito' },
    ];
    const detalleAnulado = construirDetalleClienteWeb(
      clienteBase,
      [venta],
      [{ ...cuota1, montoPagado: 0, estado: 'pendiente' as const }, cuota2],
      abonosConAnulado,
      'America/Guayaquil',
      ahora,
    );

    expect(detalleAnulado.resumen.saldoPendiente).toBe(8000);
    expect(detalleAnulado.historial.some((h) => h.esAnulado && h.motivoAnulacion === 'Error de dígito')).toBe(
      true,
    );
  });

  test('Cliente sin movimientos devuelve saldo 0, 0 créditos y comportamiento sin_creditos', () => {
    const detalle = construirDetalleClienteWeb(clienteBase, [], [], [], 'America/Guayaquil');
    expect(detalle.resumen.saldoPendiente).toBe(0);
    expect(detalle.resumen.creditosActivos).toBe(0);
    expect(detalle.cliente.comportamientoPago).toBe('sin_creditos');
    expect(detalle.historial).toEqual([]);
  });
});
