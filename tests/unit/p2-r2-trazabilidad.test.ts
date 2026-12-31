import { jest } from '@jest/globals';

const mockRegistrarAuditoria = jest.fn(() => Promise.resolve(undefined));
jest.unstable_mockModule('../../src/services/auditoria.service.js', () => ({
  registrarEventoAuditoriaSeguro: mockRegistrarAuditoria,
}));
jest.unstable_mockModule('@aws-sdk/client-s3', () => ({
  GetObjectCommand: class {},
  PutObjectCommand: class {},
  DeleteObjectCommand: class {},
  S3Client: class {
    send() {
      return Promise.reject(new Error('r2_fallo_simulado'));
    }
  },
}));

const { eliminarObjetosR2ConReintento } = await import(
  '../../src/services/almacenamientoR2.service.js'
);

describe('P2-R2 — trazabilidad cuando eliminarObjetoR2 agota reintentos', () => {
  test('registra evento de auditoría r2.eliminacion.fallida sin exponer claves ni secretos', async () => {
    const claves = [
      'R2_ACCOUNT_ID',
      'R2_BUCKET',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_PUBLIC_URL',
    ] as const;
    const prev = Object.fromEntries(claves.map((k) => [k, process.env[k]]));
    process.env.R2_ACCOUNT_ID = 'acct-test';
    process.env.R2_BUCKET = 'clearcuent-test';
    process.env.R2_ACCESS_KEY_ID = 'test-ak';
    process.env.R2_SECRET_ACCESS_KEY = 'test-sk';
    process.env.R2_PUBLIC_URL = 'https://cdn.example.invalid';

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const res = await eliminarObjetosR2ConReintento(['comprobantes/u1/a1.jpg']);

    expect(res).toEqual({ eliminadas: 0, fallidas: 1 });
    expect(mockRegistrarAuditoria).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'r2.eliminacion.fallida',
        entidad: 'almacenamiento_r2',
        resultado: 'fallo',
        motivo: 'reintentos_agotados',
        metadatos: { eliminadas: 0, fallidas: 1 },
      }),
    );

    warnSpy.mockRestore();
    for (const k of claves) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });
});
