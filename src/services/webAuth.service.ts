import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import argon2 from 'argon2';
import { Op } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { obtenerSecretoVerificacionCorreo } from '../config/entorno.js';
import {
  ContextoAuthWeb,
  IntentoAutenticacion,
  Sesion,
  SesionWeb,
  Usuario,
  VerificacionCorreo,
} from '../models/index.js';
import type { RolUsuario } from '../models/usuario.model.js';
import type { RegistroWebEntrada } from '../schemas/registro.schema.js';
import { bloquearCorreo, obtenerAhoraSerializado } from '../utils/transacciones.js';
import { crearHashComprobante, crearHmacCorreo } from '../utils/verificacionCorreo.js';
import { ErrorAuth } from './auth.service.js';
import { crearDesafio2faAdmin } from './admin2fa.service.js';
import { registrarEventoAuditoriaSeguro } from './auditoria.service.js';
import { verificarIdTokenGoogle } from './googleAuth.service.js';

const DURACION_CONTEXTO_MS = 10 * 60 * 1000;
const DURACION_SESION_MERCHANT_MS = 8 * 60 * 60 * 1000;
const MAX_INTENTOS_LOGIN_WEB = 5;
const BLOQUEO_LOGIN_WEB_MS = 15 * 60 * 1000;
const HASH_DUMMY_ARGON2 =
  '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvc29sbw$7M0H0d8j9kL1mN2oP3qR4sT5uV6wX7yZ8aB9cD0eF1g';

export class ErrorWebAuth extends Error {
  constructor(
    public readonly codigo:
      | 'datos_invalidos'
      | 'credenciales_invalidas'
      | 'acceso_bloqueado'
      | 'no_autenticado'
      | 'acceso_denegado',
    public readonly reintentarEnSegundos?: number,
  ) {
    super(codigo);
  }
}

const generarSecreto = (): string => randomBytes(32).toString('base64url');
const hashSha256 = (valor: string): string => createHash('sha256').update(valor).digest('hex');

const igualTiempoConstante = (hexEsperado: string, valorCrudo: string): boolean => {
  const recibido = hashSha256(valorCrudo);
  const a = Buffer.from(hexEsperado, 'utf8');
  const b = Buffer.from(recibido, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
};

export const extraerCookies = (cookieHeader: string | undefined): Record<string, string> => {
  const mapa: Record<string, string> = {};
  if (!cookieHeader) return mapa;
  for (const parte of cookieHeader.split(';')) {
    const idx = parte.indexOf('=');
    if (idx <= 0) continue;
    const nombre = parte.slice(0, idx).trim();
    const valor = decodeURIComponent(parte.slice(idx + 1).trim());
    mapa[nombre] = valor;
  }
  return mapa;
};

const partirPar = (valor: string | undefined): [string, string] | null => {
  if (!valor) return null;
  const idx = valor.indexOf('.');
  if (idx <= 0 || idx >= valor.length - 1) return null;
  return [valor.slice(0, idx), valor.slice(idx + 1)];
};

export const crearContextoPreAuth = async () => {
  const ahora = new Date();
  const expiraEn = new Date(ahora.getTime() + DURACION_CONTEXTO_MS);
  const id = randomUUID();
  const verificador = generarSecreto();
  const tokenCsrf = generarSecreto();

  await ContextoAuthWeb.create({
    id,
    hashVerificador: hashSha256(verificador),
    hashCsrf: hashSha256(tokenCsrf),
    creadoEn: ahora,
    expiraEn,
    consumidoEn: null,
  });

  return {
    cookieValor: `${id}.${verificador}`,
    tokenCsrf,
    expiraEn: expiraEn.toISOString(),
  };
};

export const loginWeb = async (
  cookiePre: string | undefined,
  headerCsrf: string | undefined,
  correo: string,
  contrasena: string,
) => {
  const par = partirPar(cookiePre);
  if (!par || !headerCsrf) throw new ErrorWebAuth('no_autenticado');
  const [contextoId, verificador] = par;
  const ahora = new Date();

  const contexto = await ContextoAuthWeb.findByPk(contextoId);
  if (
    !contexto ||
    contexto.consumidoEn !== null ||
    contexto.expiraEn <= ahora ||
    !igualTiempoConstante(contexto.hashVerificador, verificador) ||
    !igualTiempoConstante(contexto.hashCsrf, headerCsrf)
  ) {
    throw new ErrorWebAuth('no_autenticado');
  }

  const [consumidos] = await ContextoAuthWeb.update(
    { consumidoEn: ahora },
    { where: { id: contextoId, consumidoEn: null, expiraEn: { [Op.gt]: ahora } } },
  );
  if (consumidos !== 1) throw new ErrorWebAuth('no_autenticado');

  const correoNormalizado = correo.trim().toLowerCase();
  const registroIntento = await IntentoAutenticacion.findOne({
    where: { correo: correoNormalizado },
  });
  if (registroIntento?.bloqueadoHasta && registroIntento.bloqueadoHasta > ahora) {
    const segundos = Math.max(
      1,
      Math.ceil((registroIntento.bloqueadoHasta.getTime() - ahora.getTime()) / 1000),
    );
    throw new ErrorWebAuth('acceso_bloqueado', segundos);
  }

  const registrarFallo = async (): Promise<void> => {
    const base =
      registroIntento && (!registroIntento.bloqueadoHasta || registroIntento.bloqueadoHasta <= ahora)
        ? registroIntento.intentosFallidos
        : 0;
    const nuevosIntentos = base + 1;
    const bloqueadoHasta =
      nuevosIntentos >= MAX_INTENTOS_LOGIN_WEB
        ? new Date(ahora.getTime() + BLOQUEO_LOGIN_WEB_MS)
        : null;

    if (registroIntento) {
      registroIntento.intentosFallidos = nuevosIntentos;
      registroIntento.bloqueadoHasta = bloqueadoHasta;
      registroIntento.ultimoIntentoEn = ahora;
      await registroIntento.save();
    } else {
      await IntentoAutenticacion.create({
        id: randomUUID(),
        correo: correoNormalizado,
        intentosFallidos: nuevosIntentos,
        bloqueadoHasta,
        ultimoIntentoEn: ahora,
      });
    }
  };

  const usuario = await Usuario.findOne({ where: { correo: correoNormalizado } });
  const hashObjetivo = usuario?.hashContrasena ?? HASH_DUMMY_ARGON2;
  let claveValida: boolean;
  try {
    claveValida = await argon2.verify(hashObjetivo, contrasena);
  } catch {
    claveValida = false;
  }

  if (!usuario || !claveValida) {
    await registrarFallo();
    if (usuario?.rol === 'ADMIN') {
      await registrarEventoAuditoriaSeguro({
        actorId: usuario.id,
        actorRol: 'ADMIN',
        accion: 'admin.login',
        entidad: 'sesion_web',
        entidadId: usuario.id,
        resultado: 'fallo',
        motivo: 'credenciales_invalidas',
      });
    }
    throw new ErrorWebAuth('credenciales_invalidas');
  }

  if (usuario.rol === 'ADMIN' && usuario.accesoAdminRevocadoEn !== null) {
    await registrarFallo();
    await registrarEventoAuditoriaSeguro({
      actorId: usuario.id,
      actorRol: 'ADMIN',
      accion: 'admin.login',
      entidad: 'sesion_web',
      entidadId: usuario.id,
      resultado: 'bloqueado',
      motivo: 'acceso_admin_revocado',
    });
    throw new ErrorWebAuth('credenciales_invalidas');
  }

  if (registroIntento && (registroIntento.intentosFallidos > 0 || registroIntento.bloqueadoHasta)) {
    registroIntento.intentosFallidos = 0;
    registroIntento.bloqueadoHasta = null;
    registroIntento.ultimoIntentoEn = ahora;
    await registroIntento.save();
  }

  // P1.5: ADMIN nunca recibe sesión completa sin validar el segundo factor TOTP.
  if (usuario.rol === 'ADMIN') {
    return crearDesafio2faAdmin(usuario);
  }

  const duracionMs = DURACION_SESION_MERCHANT_MS;
  const expiraEn = new Date(ahora.getTime() + duracionMs);
  const sesionId = randomUUID();
  const sesionVerificador = generarSecreto();
  const nuevoCsrf = generarSecreto();

  await obtenerBaseDatos().transaction(async (transaction) => {
    await SesionWeb.create(
      {
        id: sesionId,
        usuarioId: usuario.id,
        rol: usuario.rol,
        hashVerificador: hashSha256(sesionVerificador),
        hashCsrf: hashSha256(nuevoCsrf),
        creadoEn: ahora,
        expiraEn,
        revocadoEn: null,
        motivoRevocacion: null,
      },
      { transaction },
    );
  });

  return {
    cookieValor: `${sesionId}.${sesionVerificador}`,
    tokenCsrf: nuevoCsrf,
    expiraEn: expiraEn.toISOString(),
    duracionMs,
    usuario: {
      id: usuario.id,
      nombre: usuario.nombre,
      negocio: usuario.negocio,
      rol: usuario.rol,
    },
  };
};

export type SesionWebVerificada = {
  sesionId: string;
  usuarioId: string;
  rol: RolUsuario;
  nombre: string;
  negocio: string;
  expiraEn: Date;
  tokenCsrf?: string;
};

export const verificarSesionWeb = async (
  cookieSid: string | undefined,
  headerCsrf?: string,
  exigirCsrf = false,
  renovarCsrf = false,
): Promise<SesionWebVerificada> => {
  const par = partirPar(cookieSid);
  if (!par) throw new ErrorWebAuth('no_autenticado');
  const [sesionId, verificador] = par;
  const ahora = new Date();

  const sesion = await SesionWeb.findByPk(sesionId);
  if (
    !sesion ||
    sesion.revocadoEn !== null ||
    sesion.expiraEn <= ahora ||
    !igualTiempoConstante(sesion.hashVerificador, verificador)
  ) {
    throw new ErrorWebAuth('no_autenticado');
  }

  if (exigirCsrf) {
    if (!headerCsrf || !igualTiempoConstante(sesion.hashCsrf, headerCsrf)) {
      throw new ErrorWebAuth('no_autenticado');
    }
  }

  const usuario = await Usuario.findByPk(sesion.usuarioId);
  if (!usuario) throw new ErrorWebAuth('no_autenticado');
  if (usuario.rol === 'ADMIN' && usuario.accesoAdminRevocadoEn !== null) {
    throw new ErrorWebAuth('no_autenticado');
  }

  let tokenCsrf: string | undefined;
  if (renovarCsrf) {
    const nuevo = generarSecreto();
    tokenCsrf = nuevo;
    sesion.hashCsrf = hashSha256(nuevo);
    await sesion.save();
  }

  return {
    sesionId: sesion.id,
    usuarioId: usuario.id,
    rol: usuario.rol,
    nombre: usuario.nombre,
    negocio: usuario.negocio,
    expiraEn: sesion.expiraEn,
    ...(tokenCsrf ? { tokenCsrf } : {}),
  };
};

export const cerrarSesionWeb = async (
  cookieSid: string | undefined,
  headerCsrf: string | undefined,
): Promise<void> => {
  const par = partirPar(cookieSid);
  if (!par) return;
  const [sesionId, verificador] = par;
  const sesion = await SesionWeb.findByPk(sesionId);
  if (
    !sesion ||
    sesion.revocadoEn !== null ||
    !igualTiempoConstante(sesion.hashVerificador, verificador)
  ) {
    return;
  }
  if (!headerCsrf || !igualTiempoConstante(sesion.hashCsrf, headerCsrf)) {
    throw new ErrorWebAuth('no_autenticado');
  }
  sesion.revocadoEn = new Date();
  sesion.motivoRevocacion = 'logout';
  await sesion.save();
};

const revocarOtrasSesiones = async (
  usuarioId: string,
  sesionActualId: string,
  motivo: string,
): Promise<number> => {
  const ahora = new Date();
  const [webCerradas] = await SesionWeb.update(
    { revocadoEn: ahora, motivoRevocacion: motivo },
    {
      where: {
        usuarioId,
        id: { [Op.ne]: sesionActualId },
        revocadoEn: null,
      },
    },
  );
  const [movilCerradas] = await Sesion.update(
    { revocadaEn: ahora },
    {
      where: {
        usuarioId,
        revocadaEn: null,
      },
    },
  );
  return webCerradas + movilCerradas;
};

export type SesionActivaDetalle = {
  id: string;
  tipo: 'web' | 'movil';
  actual: boolean;
  etiqueta: string;
  creadoEn: string;
  expiraEn: string;
  ultimaActividad: string;
};

export const obtenerCuentaWeb = async (cookieSid: string | undefined) => {
  const sesion = await verificarSesionWeb(cookieSid, undefined, false, false);
  const usuario = await Usuario.findByPk(sesion.usuarioId);
  if (!usuario) throw new ErrorWebAuth('no_autenticado');
  const ahora = new Date();
  const [sesionesWeb, sesionesMovil] = await Promise.all([
    SesionWeb.findAll({
      where: { usuarioId: usuario.id, revocadoEn: null, expiraEn: { [Op.gt]: ahora } },
      order: [['creadoEn', 'DESC']],
    }),
    Sesion.findAll({
      where: { usuarioId: usuario.id, revocadaEn: null, expiraEn: { [Op.gt]: ahora } },
      order: [['actualizadoEn', 'DESC']],
    }),
  ]);
  const sesiones: SesionActivaDetalle[] = [
    ...sesionesWeb.map((s) => ({
      id: s.id,
      tipo: 'web' as const,
      actual: s.id === sesion.sesionId,
      etiqueta: s.id === sesion.sesionId ? 'Este navegador (sesión actual)' : 'Navegador web',
      creadoEn: s.creadoEn.toISOString(),
      expiraEn: s.expiraEn.toISOString(),
      ultimaActividad: s.creadoEn.toISOString(),
    })),
    ...sesionesMovil.map((s) => ({
      id: s.id,
      tipo: 'movil' as const,
      actual: false,
      etiqueta: `App móvil · ${s.dispositivoId.slice(0, 8)}`,
      creadoEn: s.creadoEn.toISOString(),
      expiraEn: s.expiraEn.toISOString(),
      ultimaActividad: s.actualizadoEn.toISOString(),
    })),
  ].sort((a, b) => {
    if (a.actual !== b.actual) return a.actual ? -1 : 1;
    return b.ultimaActividad.localeCompare(a.ultimaActividad);
  });
  return {
    usuario: {
      id: usuario.id,
      nombre: usuario.nombre,
      negocio: usuario.negocio,
      correo: usuario.correo,
      zonaHoraria: usuario.zonaHoraria,
      rol: usuario.rol,
    },
    sesionesActivas: sesiones.length,
    sesiones,
  };
};

export const actualizarCuentaWeb = async (
  cookieSid: string | undefined,
  headerCsrf: string | undefined,
  datos: { nombre: string; negocio?: string | undefined; zonaHoraria: string },
) => {
  const sesion = await verificarSesionWeb(cookieSid, headerCsrf, true, false);
  const usuario = await Usuario.findByPk(sesion.usuarioId);
  if (!usuario) throw new ErrorWebAuth('no_autenticado');
  usuario.nombre = datos.nombre.trim();
  if (usuario.rol === 'MERCHANT' && datos.negocio !== undefined) {
    usuario.negocio = datos.negocio.trim();
  }
  usuario.zonaHoraria = datos.zonaHoraria;
  await usuario.save();
  return {
    usuario: {
      id: usuario.id,
      nombre: usuario.nombre,
      negocio: usuario.negocio,
      correo: usuario.correo,
      zonaHoraria: usuario.zonaHoraria,
      rol: usuario.rol,
    },
  };
};

export const cambiarContrasenaWeb = async (
  cookieSid: string | undefined,
  headerCsrf: string | undefined,
  contrasenaActual: string,
  contrasenaNueva: string,
): Promise<{ sesionesRevocadas: number }> => {
  const sesion = await verificarSesionWeb(cookieSid, headerCsrf, true, false);
  const usuario = await Usuario.findByPk(sesion.usuarioId);
  if (!usuario) throw new ErrorWebAuth('no_autenticado');

  const valida = await argon2.verify(usuario.hashContrasena ?? HASH_DUMMY_ARGON2, contrasenaActual);
  if (!valida) throw new ErrorWebAuth('credenciales_invalidas');

  // P0.2: alinea los parámetros Argon2id con auth/recuperación sin invalidar hashes previos en verify().
  usuario.hashContrasena = await argon2.hash(contrasenaNueva, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
  await usuario.save();

  const sesionesRevocadas = await revocarOtrasSesiones(
    usuario.id,
    sesion.sesionId,
    'cambio_contrasena',
  );
  return { sesionesRevocadas };
};

export const cerrarOtrasSesionesWeb = async (
  cookieSid: string | undefined,
  headerCsrf: string | undefined,
): Promise<{ sesionesRevocadas: number }> => {
  const sesion = await verificarSesionWeb(cookieSid, headerCsrf, true, false);
  const sesionesRevocadas = await revocarOtrasSesiones(
    sesion.usuarioId,
    sesion.sesionId,
    'cierre_otras_sesiones',
  );
  return { sesionesRevocadas };
};

export const cerrarSesionIndividualWeb = async (
  cookieSid: string | undefined,
  headerCsrf: string | undefined,
  tipo: 'web' | 'movil',
  id: string,
): Promise<{ revocada: boolean }> => {
  const sesion = await verificarSesionWeb(cookieSid, headerCsrf, true, false);
  const ahora = new Date();
  if (tipo === 'web') {
    if (id === sesion.sesionId) {
      throw new ErrorWebAuth('datos_invalidos');
    }
    const [actualizadas] = await SesionWeb.update(
      { revocadoEn: ahora, motivoRevocacion: 'cierre_individual' },
      { where: { id, usuarioId: sesion.usuarioId, revocadoEn: null } },
    );
    return { revocada: actualizadas > 0 };
  }
  const [actualizadas] = await Sesion.update(
    { revocadaEn: ahora },
    { where: { id, usuarioId: sesion.usuarioId, revocadaEn: null } },
  );
  return { revocada: actualizadas > 0 };
};

export const loginWebConGoogle = async (
  idToken: string,
  negocio?: string,
  zonaHoraria?: string,
) => {
  let perfil: Awaited<ReturnType<typeof verificarIdTokenGoogle>>;
  try {
    perfil = await verificarIdTokenGoogle(idToken);
  } catch (err) {
    if (err instanceof Error && err.message === 'google_no_configurado') {
      throw new ErrorWebAuth('datos_invalidos');
    }
    throw new ErrorWebAuth('credenciales_invalidas');
  }

  const ahora = new Date();
  let usuario = await Usuario.findOne({
    where: {
      [Op.or]: [{ googleSub: perfil.googleSub }, { correo: perfil.correo }],
    },
  });

  // AM-47: ADMIN nunca inicia sesión por Google.
  if (usuario && usuario.rol !== 'MERCHANT') {
    throw new ErrorWebAuth('acceso_denegado');
  }

  if (!usuario) {
    if (!negocio?.trim()) {
      return {
        requiereRegistro: true as const,
        perfilGoogle: { nombre: perfil.nombre, correo: perfil.correo },
      };
    }
    usuario = await Usuario.create({
      id: randomUUID(),
      nombre: perfil.nombre,
      negocio: negocio.trim(),
      correo: perfil.correo,
      hashContrasena: null,
      googleSub: perfil.googleSub,
      rol: 'MERCHANT',
      zonaHoraria: zonaHoraria?.trim() || 'America/Guayaquil',
      politicaAceptadaEn: ahora,
      terminosAceptadosEn: ahora,
      mayoriaEdadDeclaradaEn: ahora,
    });
  } else if (!usuario.googleSub) {
    usuario.googleSub = perfil.googleSub;
    await usuario.save();
  }

  const duracionMs = DURACION_SESION_MERCHANT_MS;
  const expiraEn = new Date(ahora.getTime() + duracionMs);
  const sesionId = randomUUID();
  const sesionVerificador = generarSecreto();
  const nuevoCsrf = generarSecreto();

  await SesionWeb.create({
    id: sesionId,
    usuarioId: usuario.id,
    rol: 'MERCHANT',
    hashVerificador: hashSha256(sesionVerificador),
    hashCsrf: hashSha256(nuevoCsrf),
    creadoEn: ahora,
    expiraEn,
    revocadoEn: null,
    motivoRevocacion: null,
  });

  return {
    requiereRegistro: false as const,
    cookieValor: `${sesionId}.${sesionVerificador}`,
    tokenCsrf: nuevoCsrf,
    expiraEn: expiraEn.toISOString(),
    duracionMs,
    usuario: {
      id: usuario.id,
      nombre: usuario.nombre,
      negocio: usuario.negocio,
      rol: 'MERCHANT' as const,
    },
  };
};

export const registrarWeb = async (entrada: RegistroWebEntrada) => {
  let correoHmac: string;
  let hashComprobante: string;
  try {
    correoHmac = crearHmacCorreo(entrada.correo);
    hashComprobante = crearHashComprobante(entrada.comprobanteVerificacion);
  } catch {
    throw new ErrorAuth('servicio_no_disponible');
  }

  return obtenerBaseDatos().transaction(async (transaction) => {
    await bloquearCorreo(entrada.correo, transaction);
    const ahora = await obtenerAhoraSerializado(transaction);

    const correoExistente = await Usuario.findOne({
      where: { correo: entrada.correo },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (correoExistente) {
      throw new ErrorAuth('correo_ya_registrado');
    }

    const verificacion = await VerificacionCorreo.findOne({
      where: { hashComprobante },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (
      !verificacion ||
      verificacion.correoHmac !== correoHmac ||
      verificacion.verificadoEn === null ||
      verificacion.usadoEn !== null ||
      verificacion.invalidadoEn !== null ||
      verificacion.expiraComprobanteEn === null ||
      verificacion.expiraComprobanteEn.getTime() <= ahora.getTime()
    ) {
      throw new ErrorAuth('codigo_invalido_o_vencido');
    }

    const hashContrasena = await argon2.hash(entrada.contrasena, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    const usuarioId = randomUUID();
    const usuario = await Usuario.create(
      {
        id: usuarioId,
        nombre: entrada.nombre,
        negocio: entrada.negocio,
        correo: entrada.correo,
        hashContrasena,
        rol: 'MERCHANT',
        zonaHoraria: entrada.zonaHoraria,
        politicaAceptadaEn: ahora,
        terminosAceptadosEn: ahora,
        mayoriaEdadDeclaradaEn: ahora,
      },
      { transaction },
    );

    await verificacion.update(
      { usadoEn: ahora, usuarioId },
      { transaction },
    );

    const duracionMs = DURACION_SESION_MERCHANT_MS;
    const expiraEn = new Date(ahora.getTime() + duracionMs);
    const sesionId = randomUUID();
    const sesionVerificador = generarSecreto();
    const nuevoCsrf = generarSecreto();

    await SesionWeb.create(
      {
        id: sesionId,
        usuarioId: usuario.id,
        rol: 'MERCHANT',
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
        rol: 'MERCHANT' as const,
      },
    };
  });
};

const VIGENCIA_REAUTH_MS = 5 * 60 * 1000;

interface PayloadReauthWeb {
  uid: string;
  sid: string;
  met: 'contrasena' | 'google';
  exp: number;
}

const firmarPayloadReauth = (payloadB64: string): string =>
  createHmac('sha256', obtenerSecretoVerificacionCorreo())
    .update(`reauth-web:${payloadB64}`)
    .digest('base64url');

export const emitirTokenReautenticacion = (
  usuarioId: string,
  sesionWebId: string,
  metodo: 'contrasena' | 'google',
): { reautenticacion_token: string; expira_en: string } => {
  const exp = Date.now() + VIGENCIA_REAUTH_MS;
  const payload: PayloadReauthWeb = { uid: usuarioId, sid: sesionWebId, met: metodo, exp };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const firma = firmarPayloadReauth(payloadB64);
  return {
    reautenticacion_token: `${payloadB64}.${firma}`,
    expira_en: new Date(exp).toISOString(),
  };
};

export const verificarTokenReautenticacion = (
  token: string,
  usuarioId: string,
  sesionWebId: string,
): boolean => {
  const partes = token.split('.');
  if (partes.length !== 2) return false;
  const [payloadB64, firma] = partes;
  if (!payloadB64 || !firma) return false;
  const firmaEsperada = firmarPayloadReauth(payloadB64);
  const a = Buffer.from(firma, 'utf8');
  const b = Buffer.from(firmaEsperada, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<PayloadReauthWeb>;
    return (
      parsed.uid === usuarioId &&
      parsed.sid === sesionWebId &&
      (parsed.met === 'contrasena' || parsed.met === 'google') &&
      typeof parsed.exp === 'number' &&
      parsed.exp > Date.now()
    );
  } catch {
    return false;
  }
};

export const verificarCredencialReautenticacion = async (
  usuario: Usuario,
  entrada: { contrasena?: string | undefined; idTokenGoogle?: string | undefined },
): Promise<'contrasena' | 'google'> => {
  if (entrada.contrasena) {
    if (!usuario.hashContrasena) {
      throw new ErrorWebAuth('credenciales_invalidas');
    }
    const valida = await argon2.verify(usuario.hashContrasena, entrada.contrasena);
    if (!valida) {
      throw new ErrorWebAuth('credenciales_invalidas');
    }
    return 'contrasena';
  }
  if (entrada.idTokenGoogle) {
    let perfil: Awaited<ReturnType<typeof verificarIdTokenGoogle>>;
    try {
      perfil = await verificarIdTokenGoogle(entrada.idTokenGoogle);
    } catch {
      throw new ErrorWebAuth('credenciales_invalidas');
    }
    const coincideSub = Boolean(usuario.googleSub && usuario.googleSub === perfil.googleSub);
    const coincideCorreo =
      usuario.correo.trim().toLowerCase() === perfil.correo.trim().toLowerCase();
    if (!coincideSub && !coincideCorreo) {
      throw new ErrorWebAuth('credenciales_invalidas');
    }
    return 'google';
  }
  throw new ErrorWebAuth('datos_invalidos');
};

export const reautenticarWeb = async (
  cookieSid: string | undefined,
  tokenCsrf: string | undefined,
  entrada: { contrasena?: string | undefined; idTokenGoogle?: string | undefined },
) => {
  const verificada = await verificarSesionWeb(cookieSid, tokenCsrf, true);
  if (!verificada || verificada.rol !== 'MERCHANT') {
    throw new ErrorWebAuth('no_autenticado');
  }
  const usuario = await Usuario.findByPk(verificada.usuarioId);
  if (!usuario) {
    throw new ErrorWebAuth('no_autenticado');
  }
  const metodo = await verificarCredencialReautenticacion(usuario, entrada);
  return {
    ...emitirTokenReautenticacion(usuario.id, verificada.sesionId, metodo),
    metodo,
  };
};
