import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto';

import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import type { Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { obtenerSecretoVerificacionCorreo } from '../config/entorno.js';
import {
  AdminCodigoRecuperacion,
  AdminDesafio2fa,
  AdminTotp,
  SesionWeb,
  Usuario,
} from '../models/index.js';
import { registrarEventoAuditoriaSeguro } from './auditoria.service.js';
import { ErrorWebAuth } from './webAuth.service.js';

const VIGENCIA_DESAFIO_MS = 10 * 60 * 1000;
const DURACION_SESION_ADMIN_MS = 15 * 60 * 1000;
const MAX_INTENTOS_2FA = 5;
const BLOQUEO_2FA_MS = 15 * 60 * 1000;

const obtenerClaveCifradoTotp = (): Buffer =>
  createHash('sha256')
    .update(obtenerSecretoVerificacionCorreo())
    .update(':admin-totp-aes-v1')
    .digest();

const cifrarSecretoTotp = (secretoBase32: string): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', obtenerClaveCifradoTotp(), iv);
  const enc = Buffer.concat([cipher.update(secretoBase32, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
};

const descifrarSecretoTotp = (valor: string): string => {
  const [ivB64, tagB64, encB64] = valor.split('.');
  if (!ivB64 || !tagB64 || !encB64) throw new Error('secreto_totp_invalido');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    obtenerClaveCifradoTotp(),
    Buffer.from(ivB64, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(encB64, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
};

const hashSha256 = (valor: string): string => createHash('sha256').update(valor).digest('hex');

const hashCodigoRecuperacion = (usuarioId: string, codigoNormalizado: string): string =>
  createHmac('sha256', obtenerClaveCifradoTotp())
    .update(`${usuarioId}:${codigoNormalizado}`)
    .digest('hex');

const generarCodigosRecuperacionPlanos = (cantidad = 8): string[] => {
  const lista: string[] = [];
  for (let i = 0; i < cantidad; i++) {
    const raw = randomBytes(6).toString('hex').toUpperCase();
    lista.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`);
  }
  return lista;
};

const emitirSesionAdminCompleta = async (
  usuario: Usuario,
  transaction: Transaction,
) => {
  const ahora = new Date();
  // AM-47: una sola sesión ADMIN activa; revoca sesiones previas al completar el segundo factor.
  await SesionWeb.update(
    { revocadoEn: ahora, motivoRevocacion: 'nueva_sesion_admin_2fa' },
    { where: { usuarioId: usuario.id, rol: 'ADMIN', revocadoEn: null }, transaction },
  );

  const duracionMs = DURACION_SESION_ADMIN_MS;
  const expiraEn = new Date(ahora.getTime() + duracionMs);
  const sesionId = randomUUID();
  const sesionVerificador = randomBytes(32).toString('base64url');
  const nuevoCsrf = randomBytes(32).toString('base64url');

  await SesionWeb.create(
    {
      id: sesionId,
      usuarioId: usuario.id,
      rol: 'ADMIN',
      hashVerificador: hashSha256(sesionVerificador),
      hashCsrf: hashSha256(nuevoCsrf),
      creadoEn: ahora,
      expiraEn,
      revocadoEn: null,
      motivoRevocacion: null,
    },
    { transaction },
  );

  return {
    cookieValor: `${sesionId}.${sesionVerificador}`,
    tokenCsrf: nuevoCsrf,
    expiraEn: expiraEn.toISOString(),
    duracionMs,
    usuario: {
      id: usuario.id,
      nombre: usuario.nombre,
      negocio: usuario.negocio,
      rol: 'ADMIN' as const,
    },
  };
};

export const crearDesafio2faAdmin = async (
  usuario: Usuario,
  transaction?: Transaction,
) => {
  const ejecutar = async (t: Transaction) => {
    const totp = await AdminTotp.findByPk(usuario.id, { transaction: t });
    const tipo: 'configurar' | 'verificar' = totp?.habilitado ? 'verificar' : 'configurar';
    const ahora = new Date();
    const id = randomUUID();
    const secreto = randomBytes(32).toString('base64url');
    await AdminDesafio2fa.create(
      {
        id,
        usuarioId: usuario.id,
        hashDesafio: hashSha256(secreto),
        tipo,
        expiraEn: new Date(ahora.getTime() + VIGENCIA_DESAFIO_MS),
        usadoEn: null,
        creadoEn: ahora,
      },
      { transaction: t },
    );
    return {
      requiere2fa: true as const,
      modo2fa: tipo,
      desafioToken: `${id}.${secreto}`,
      expiraEn: new Date(ahora.getTime() + VIGENCIA_DESAFIO_MS).toISOString(),
    };
  };
  if (transaction) return ejecutar(transaction);
  return obtenerBaseDatos().transaction(ejecutar);
};

const validarDesafio2fa = async (
  desafioToken: string,
  tipoEsperado: 'configurar' | 'verificar',
  transaction: Transaction,
): Promise<{ desafio: AdminDesafio2fa; usuario: Usuario }> => {
  const idx = desafioToken.indexOf('.');
  if (idx <= 0 || idx >= desafioToken.length - 1) {
    throw new ErrorWebAuth('no_autenticado');
  }
  const id = desafioToken.slice(0, idx);
  const secreto = desafioToken.slice(idx + 1);
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw new ErrorWebAuth('no_autenticado');
  }
  const desafio = await AdminDesafio2fa.findByPk(id, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (
    !desafio ||
    desafio.tipo !== tipoEsperado ||
    desafio.usadoEn !== null ||
    new Date(desafio.expiraEn).getTime() <= Date.now() ||
    desafio.hashDesafio !== hashSha256(secreto)
  ) {
    throw new ErrorWebAuth('no_autenticado');
  }
  const usuario = await Usuario.findByPk(desafio.usuarioId, { transaction });
  if (!usuario || usuario.rol !== 'ADMIN') {
    throw new ErrorWebAuth('acceso_denegado');
  }
  return { desafio, usuario };
};

export const prepararConfiguracionTotpAdmin = async (desafioToken: string) =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const { usuario } = await validarDesafio2fa(desafioToken, 'configurar', transaction);
    const existente = await AdminTotp.findByPk(usuario.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (existente?.habilitado) {
      throw new ErrorWebAuth('datos_invalidos');
    }

    const secret = new OTPAuth.Secret({ size: 20 });
    const ahora = new Date();
    const secretoCifrado = cifrarSecretoTotp(secret.base32);

    if (existente) {
      existente.secretoCifrado = secretoCifrado;
      existente.actualizadoEn = ahora;
      await existente.save({ transaction });
    } else {
      await AdminTotp.create(
        {
          usuarioId: usuario.id,
          secretoCifrado,
          habilitado: false,
          confirmadoEn: null,
          ultimoPasoUsado: null,
          intentosFallidos: 0,
          bloqueadoHasta: null,
          creadoEn: ahora,
          actualizadoEn: ahora,
        },
        { transaction },
      );
    }

    const totp = new OTPAuth.TOTP({
      issuer: 'ClearCuent Admin',
      label: usuario.correo,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });
    const otpauthUri = totp.toString();
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 1 });
    return {
      otpauthUri,
      qrDataUrl,
      secretoManual: secret.base32,
    };
  });

export const confirmarConfiguracionTotpAdmin = async (
  desafioToken: string,
  codigoTotp: string,
) => {
  const resultado = await obtenerBaseDatos().transaction(async (transaction) => {
    const { desafio, usuario } = await validarDesafio2fa(desafioToken, 'configurar', transaction);
    const reg = await AdminTotp.findByPk(usuario.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!reg || reg.habilitado) {
      throw new ErrorWebAuth('datos_invalidos');
    }

    const secretoBase32 = descifrarSecretoTotp(reg.secretoCifrado);
    const totp = new OTPAuth.TOTP({
      issuer: 'ClearCuent Admin',
      label: usuario.correo,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretoBase32),
    });
    const delta = totp.validate({ token: codigoTotp.trim(), window: 1 });
    if (delta === null) {
      await registrarEventoAuditoriaSeguro({
        actorId: usuario.id,
        actorRol: 'ADMIN',
        accion: 'admin.2fa.configurar',
        entidad: 'admin_totp',
        entidadId: usuario.id,
        resultado: 'fallo',
        motivo: 'codigo_totp_invalido',
      });
      throw new ErrorWebAuth('credenciales_invalidas');
    }

    const pasoActual = Math.floor(Date.now() / 30_000) + delta;
    const ahora = new Date();
    reg.habilitado = true;
    reg.confirmadoEn = ahora;
    reg.ultimoPasoUsado = pasoActual;
    reg.intentosFallidos = 0;
    reg.bloqueadoHasta = null;
    reg.actualizadoEn = ahora;
    await reg.save({ transaction });

    await AdminCodigoRecuperacion.destroy({ where: { usuarioId: usuario.id }, transaction });
    const codigosPlanos = generarCodigosRecuperacionPlanos(8);
    for (const codigo of codigosPlanos) {
      await AdminCodigoRecuperacion.create(
        {
          id: randomUUID(),
          usuarioId: usuario.id,
          hashCodigo: hashCodigoRecuperacion(usuario.id, codigo),
          usadoEn: null,
          creadoEn: ahora,
        },
        { transaction },
      );
    }

    desafio.usadoEn = ahora;
    await desafio.save({ transaction });

    const sesion = await emitirSesionAdminCompleta(usuario, transaction);
    await registrarEventoAuditoriaSeguro({
      actorId: usuario.id,
      actorRol: 'ADMIN',
      accion: 'admin.2fa.configurar',
      entidad: 'admin_totp',
      entidadId: usuario.id,
      resultado: 'exito',
      transaction,
    });

    return {
      ...sesion,
      codigosRecuperacion: codigosPlanos,
    };
  });
  return resultado;
};

export const verificar2faAdmin = async (
  desafioToken: string,
  entrada: { codigoTotp?: string | undefined; codigoRecuperacion?: string | undefined },
) => {
  const resultado = await obtenerBaseDatos().transaction(async (transaction) => {
    const { desafio, usuario } = await validarDesafio2fa(desafioToken, 'verificar', transaction);
    const reg = await AdminTotp.findByPk(usuario.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!reg || !reg.habilitado) {
      throw new ErrorWebAuth('no_autenticado');
    }

    const ahora = new Date();
    if (reg.bloqueadoHasta && new Date(reg.bloqueadoHasta).getTime() > ahora.getTime()) {
      const segundos = Math.max(
        1,
        Math.ceil((new Date(reg.bloqueadoHasta).getTime() - ahora.getTime()) / 1000),
      );
      await registrarEventoAuditoriaSeguro({
        actorId: usuario.id,
        actorRol: 'ADMIN',
        accion: 'admin.2fa.verificar',
        entidad: 'admin_totp',
        entidadId: usuario.id,
        resultado: 'bloqueado',
        motivo: 'bloqueo_temporal_intentos_2fa',
        transaction,
      });
      return { fallo: 'acceso_bloqueado' as const, segundos };
    }

    let valido = false;
    let metodo: 'totp' | 'recuperacion' = 'totp';
    if (entrada.codigoTotp) {
      const secretoBase32 = descifrarSecretoTotp(reg.secretoCifrado);
      const totp = new OTPAuth.TOTP({
        issuer: 'ClearCuent Admin',
        label: usuario.correo,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(secretoBase32),
      });
      const delta = totp.validate({ token: entrada.codigoTotp.trim(), window: 1 });
      if (delta !== null) {
        const paso = Math.floor(Date.now() / 30_000) + delta;
        if (reg.ultimoPasoUsado === null || paso > Number(reg.ultimoPasoUsado)) {
          valido = true;
          reg.ultimoPasoUsado = paso;
        }
      }
    } else if (entrada.codigoRecuperacion) {
      metodo = 'recuperacion';
      const normalizado = entrada.codigoRecuperacion.trim().toUpperCase();
      const hash = hashCodigoRecuperacion(usuario.id, normalizado);
      const codigoRow = await AdminCodigoRecuperacion.findOne({
        where: { usuarioId: usuario.id, hashCodigo: hash, usadoEn: null },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (codigoRow) {
        codigoRow.usadoEn = ahora;
        await codigoRow.save({ transaction });
        valido = true;
      }
    }

    if (!valido) {
      const nuevosIntentos = Number(reg.intentosFallidos) + 1;
      reg.intentosFallidos = nuevosIntentos;
      if (nuevosIntentos >= MAX_INTENTOS_2FA) {
        reg.bloqueadoHasta = new Date(ahora.getTime() + BLOQUEO_2FA_MS);
      }
      reg.actualizadoEn = ahora;
      await reg.save({ transaction });
      await registrarEventoAuditoriaSeguro({
        actorId: usuario.id,
        actorRol: 'ADMIN',
        accion: 'admin.2fa.verificar',
        entidad: 'admin_totp',
        entidadId: usuario.id,
        resultado: 'fallo',
        motivo: `codigo_${metodo}_invalido`,
        transaction,
      });
      return { fallo: 'credenciales_invalidas' as const };
    }

    reg.intentosFallidos = 0;
    reg.bloqueadoHasta = null;
    reg.actualizadoEn = ahora;
    await reg.save({ transaction });

    desafio.usadoEn = ahora;
    await desafio.save({ transaction });

    const sesion = await emitirSesionAdminCompleta(usuario, transaction);
    await registrarEventoAuditoriaSeguro({
      actorId: usuario.id,
      actorRol: 'ADMIN',
      accion: metodo === 'recuperacion' ? 'admin.2fa.recuperar' : 'admin.2fa.verificar',
      entidad: 'admin_totp',
      entidadId: usuario.id,
      resultado: 'exito',
      metadatos: { metodo },
      transaction,
    });

    return { fallo: null, sesion };
  });

  if (resultado.fallo === 'acceso_bloqueado') {
    throw new ErrorWebAuth('acceso_bloqueado', resultado.segundos);
  }
  if (resultado.fallo === 'credenciales_invalidas') {
    throw new ErrorWebAuth('credenciales_invalidas');
  }
  return resultado.sesion;
};
