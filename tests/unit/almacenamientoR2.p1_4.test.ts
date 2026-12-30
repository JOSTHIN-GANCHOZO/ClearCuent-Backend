import { jest } from '@jest/globals';

const mockSend = jest.fn<() => Promise<unknown>>();

jest.unstable_mockModule('@aws-sdk/client-s3', () => ({
  S3Client: class {
    send = mockSend;
  },
  PutObjectCommand: class {
    constructor(public input: unknown) {}
  },
  GetObjectCommand: class {
    constructor(public input: unknown) {}
  },
  DeleteObjectCommand: class {
    constructor(public input: unknown) {}
  },
}));

const { eliminarObjetoR2 } = await import('../../src/services/almacenamientoR2.service.js');

describe('P1.4 — Reintentos de borrado en R2', () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.R2_ACCOUNT_ID = 'acc-test';
    process.env.R2_ACCESS_KEY_ID = 'key-test';
    process.env.R2_SECRET_ACCESS_KEY = 'secret-test';
    process.env.R2_BUCKET = 'bucket-test';
    process.env.R2_PUBLIC_URL = 'https://cdn.test';
  });

  afterAll(() => {
    process.env = prevEnv;
  });

  test('reintenta 3 veces ante fallo de R2 y devuelve false sin lanzar excepción', async () => {
    mockSend.mockRejectedValue(new Error('r2_down'));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const ok = await eliminarObjetoR2('comprobantes/u1/a1.jpg', 3);
      expect(ok).toBe(false);
      expect(mockSend).toHaveBeenCalledTimes(3);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
