import { randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';

const verificarMock = jest.fn<() => Promise<{ googleSub: string; correo: string; nombre: string }>>();

jest.unstable_mockModule('../../src/services/googleAuth.service.js', () => ({
  verificarIdTokenGoogle: verificarMock,
}));

const { obtenerBaseDatos } = await import('../../src/config/baseDatos.js');
const {
  inicializarModelos,
  Usuario,
  Dispositivo,
  Sesion,
  SesionWeb,
  ControlOperacion,
  ConciliacionControl,
} = await import('../../src/models/index.js');
const { recuperarControlWeb } = await import('../../src/services/controlOperaciones.service.js');

describe('C01-02 — Reautenticación Google en cuenta sin contraseña', () => {
  const usuarios = new Set<string>();

  beforeAll(() => {
    inicializarModelos(obtenerBaseDatos());
  });

  afterAll(async () => {
    const ids = [...usuarios];
    if (ids.length) {
      await ConciliacionControl.destroy({ where: { usuarioId: ids } });
      await ControlOperacion.destroy({ where: { usuarioId: ids } });
      await SesionWeb.destroy({ where: { usuarioId: ids } });
      await Sesion.destroy({ where: { usuarioId: ids } });
      await Dispositivo.destroy({ where: { usuarioId: ids } });
      await Usuario.destroy({ where: { id: ids } });
    }
    await obtenerBaseDatos().close();
  });

  test('C01-02: cuenta solo-Google reautentica con token Google válido y rechaza token ajeno', async () => {
    const usuarioId = randomUUID();
    usuarios.add(usuarioId);
    const ahora = new Date();
    const googleSub = `sub-${randomUUID()}`;
    const correo = `google-c01-${randomUUID().slice(0, 8)}@clearcuent.test`;

    await Usuario.create({
      id: usuarioId,
      nombre: 'Comerciante Google',
      negocio: 'Tienda Google',
      correo,
      hashContrasena: null,
      googleSub,
      rol: 'MERCHANT',
      zonaHoraria: 'America/Guayaquil',
      politicaAceptadaEn: ahora,
      terminosAceptadosEn: ahora,
      mayoriaEdadDeclaradaEn: ahora,
    });
    const dispositivoId = randomUUID();
    await Dispositivo.create({
      id: dispositivoId,
      usuarioId,
      creadoEn: ahora,
      actualizadoEn: ahora,
    });
    const sesionWebId = randomUUID();
    await SesionWeb.create({
      id: sesionWebId,
      usuarioId,
      rol: 'MERCHANT',
      hashVerificador: 'a'.repeat(64),
      hashCsrf: 'b'.repeat(64),
      creadoEn: ahora,
      expiraEn: new Date(ahora.getTime() + 3600_000),
      revocadoEn: null,
      motivoRevocacion: null,
    });

    // Token de otra cuenta Google se rechaza con reautenticacion_requerida.
    verificarMock.mockResolvedValueOnce({
      googleSub: 'sub-otro',
      correo: 'otro@clearcuent.test',
      nombre: 'Otro',
    });
    await expect(
      recuperarControlWeb(usuarioId, sesionWebId, randomUUID(), 'recuperar', {
        idTokenGoogle: 'token-google-ajeno-1234567890',
      }),
    ).rejects.toMatchObject({ codigo: 'reautenticacion_requerida' });

    // Token de la misma cuenta Google permite recuperar y revoca el dispositivo móvil.
    verificarMock.mockResolvedValueOnce({
      googleSub,
      correo,
      nombre: 'Comerciante Google',
    });
    const res = await recuperarControlWeb(usuarioId, sesionWebId, randomUUID(), 'recuperar', {
      idTokenGoogle: 'token-google-valido-1234567890',
      motivo: 'Celular extraviado',
    });
    expect(res).toMatchObject({
      estado: 'web_activo',
      titular: 'web',
      requiere_conciliacion: true,
      dispositivo_id: null,
    });
    const disp = await Dispositivo.findByPk(dispositivoId);
    expect(disp?.revocadoEn).not.toBeNull();
  });
});
