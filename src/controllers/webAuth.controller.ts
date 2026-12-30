import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { contrasenaFuerteSchema } from '../schemas/contrasena.schema.js';

import { esProduccion } from '../config/entorno.js';
import { registroWebSchema } from '../schemas/registro.schema.js';
import {
  confirmarConfiguracionTotpAdmin,
  prepararConfiguracionTotpAdmin,
  verificar2faAdmin,
} from '../services/admin2fa.service.js';
import {
  actualizarCuentaWeb,
  cambiarContrasenaWeb,
  cerrarOtrasSesionesWeb,
  cerrarSesionIndividualWeb,
  cerrarSesionWeb,
  crearContextoPreAuth,
  ErrorWebAuth,
  extraerCookies,
  loginWeb,
  loginWebConGoogle,
  obtenerCuentaWeb,
  reautenticarWeb,
  registrarWeb,
  verificarSesionWeb,
} from '../services/webAuth.service.js';

export const COOKIE_PRE_WEB = 'cc_web_pre';
export const COOKIE_SID_WEB = 'cc_web_sid';

const loginWebSchema = z
  .object({
    correo: z.string().trim().email().max(254),
    contrasena: z.string().min(1).max(200),
  })
  .strict();

const loginWebGoogleSchema = z
  .object({
    idToken: z.string().trim().min(20).max(4096),
    negocio: z.string().trim().min(2).max(160).optional(),
    zonaHoraria: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

const zonaHorariaValida = (tz: string): boolean => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const actualizarCuentaWebSchema = z
  .object({
    nombre: z.string().trim().min(2).max(120),
    negocio: z.string().trim().min(2).max(120).optional(),
    zonaHoraria: z.string().trim().min(3).max(80).refine(zonaHorariaValida),
  })
  .strict();

// P0.2 / RF-01 CA3: unifica la política de contraseñas del portal web con registro y recuperación.
const cambiarContrasenaWebSchema = z
  .object({
    contrasenaActual: z.string().min(1).max(200),
    contrasenaNueva: contrasenaFuerteSchema,
  })
  .strict()
  .refine((d) => d.contrasenaActual !== d.contrasenaNueva);

const opcionesCookie = (path: string, maxAgeMs: number) => ({
  httpOnly: true,
  secure: esProduccion(),
  sameSite: 'strict' as const,
  path,
  maxAge: maxAgeMs,
});

export const obtenerCsrfWeb = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const contexto = await crearContextoPreAuth();
    res.cookie(COOKIE_PRE_WEB, contexto.cookieValor, opcionesCookie('/api/v1/web/auth', 10 * 60 * 1000));
    res.status(200).json({ tokenCsrf: contexto.tokenCsrf, expiraEn: contexto.expiraEn });
  } catch (error) {
    next(error);
  }
};

export const iniciarSesionWeb = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = loginWebSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const cookies = extraerCookies(req.header('cookie'));
    const resultado = await loginWeb(
      cookies[COOKIE_PRE_WEB],
      req.header('x-csrf-token'),
      parsed.data.correo,
      parsed.data.contrasena,
    );
    if ('requiere2fa' in resultado && resultado.requiere2fa) {
      res.status(200).json({
        requiere2fa: true,
        modo2fa: resultado.modo2fa,
        desafioToken: resultado.desafioToken,
        expiraEn: resultado.expiraEn,
      });
      return;
    }
    if (!('cookieValor' in resultado)) return;
    res.clearCookie(COOKIE_PRE_WEB, { path: '/api/v1/web/auth' });
    res.cookie(COOKIE_SID_WEB, resultado.cookieValor, opcionesCookie('/api/v1', resultado.duracionMs));
    res.setHeader('X-CSRF-Token', resultado.tokenCsrf);
    res.status(200).json({
      usuario: resultado.usuario,
      tokenCsrf: resultado.tokenCsrf,
      expiraEn: resultado.expiraEn,
    });
  } catch (error) {
    next(error);
  }
};

export const iniciarSesionWebGoogle = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = loginWebGoogleSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const resultado = await loginWebConGoogle(
      parsed.data.idToken,
      parsed.data.negocio,
      parsed.data.zonaHoraria,
    );
    if (resultado.requiereRegistro) {
      res.status(200).json({
        requiereRegistro: true,
        perfilGoogle: resultado.perfilGoogle,
      });
      return;
    }
    res.clearCookie(COOKIE_PRE_WEB, { path: '/api/v1/web/auth' });
    res.cookie(COOKIE_SID_WEB, resultado.cookieValor, opcionesCookie('/api/v1', resultado.duracionMs));
    res.setHeader('X-CSRF-Token', resultado.tokenCsrf);
    res.status(200).json({
      requiereRegistro: false,
      usuario: resultado.usuario,
      tokenCsrf: resultado.tokenCsrf,
      expiraEn: resultado.expiraEn,
    });
  } catch (error) {
    next(error);
  }
};

export const registrarCuentaWeb = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = registroWebSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: parsed.error.issues[0]?.message ?? 'Los datos enviados no son válidos',
        detalles: parsed.error.issues,
      },
    });
    return;
  }
  try {
    const resultado = await registrarWeb(parsed.data);
    res.clearCookie(COOKIE_PRE_WEB, { path: '/api/v1/web/auth' });
    res.cookie(COOKIE_SID_WEB, resultado.cookieValor, opcionesCookie('/api/v1', resultado.duracionMs));
    res.setHeader('X-CSRF-Token', resultado.tokenCsrf);
    res.status(201).json({
      usuario: resultado.usuario,
      tokenCsrf: resultado.tokenCsrf,
      expiraEn: resultado.expiraEn,
    });
  } catch (error) {
    next(error);
  }
};

export const obtenerSesionWeb = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cookies = extraerCookies(req.header('cookie'));
    const sesion = await verificarSesionWeb(cookies[COOKIE_SID_WEB], undefined, false, true);
    res.status(200).json({
      usuario: {
        id: sesion.usuarioId,
        nombre: sesion.nombre,
        negocio: sesion.negocio,
        rol: sesion.rol,
      },
      tokenCsrf: sesion.tokenCsrf,
      expiraEn: sesion.expiraEn.toISOString(),
    });
  } catch (error) {
    next(error);
  }
};

export const cerrarSesionWebControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cookies = extraerCookies(req.header('cookie'));
    await cerrarSesionWeb(cookies[COOKIE_SID_WEB], req.header('x-csrf-token'));
    res.clearCookie(COOKIE_SID_WEB, { path: '/api/v1' });
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const obtenerCuentaWebControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cookies = extraerCookies(req.header('cookie'));
    res.status(200).json(await obtenerCuentaWeb(cookies[COOKIE_SID_WEB]));
  } catch (error) {
    next(error);
  }
};

export const actualizarCuentaWebControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = actualizarCuentaWebSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const cookies = extraerCookies(req.header('cookie'));
    res.status(200).json(
      await actualizarCuentaWeb(cookies[COOKIE_SID_WEB], req.header('x-csrf-token'), parsed.data),
    );
  } catch (error) {
    next(error);
  }
};

export const cambiarContrasenaWebControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = cambiarContrasenaWebSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const cookies = extraerCookies(req.header('cookie'));
    res.status(200).json(
      await cambiarContrasenaWeb(
        cookies[COOKIE_SID_WEB],
        req.header('x-csrf-token'),
        parsed.data.contrasenaActual,
        parsed.data.contrasenaNueva,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const cerrarOtrasSesionesWebControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cookies = extraerCookies(req.header('cookie'));
    res.status(200).json(
      await cerrarOtrasSesionesWeb(cookies[COOKIE_SID_WEB], req.header('x-csrf-token')),
    );
  } catch (error) {
    next(error);
  }
};

const sesionIndividualParamsSchema = z.object({
  tipo: z.enum(['web', 'movil']),
  id: z.string().uuid(),
});

export const cerrarSesionIndividualWebControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = sesionIndividualParamsSchema.safeParse(req.params);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const cookies = extraerCookies(req.header('cookie'));
    res.status(200).json(
      await cerrarSesionIndividualWeb(
        cookies[COOKIE_SID_WEB],
        req.header('x-csrf-token'),
        parsed.data.tipo,
        parsed.data.id,
      ),
    );
  } catch (error) {
    next(error);
  }
};

const reautenticarWebSchema = z
  .object({
    contrasena: z.string().min(1).max(200).optional(),
    id_token_google: z.string().trim().min(20).max(4096).optional(),
  })
  .strict()
  .refine((d) => Boolean(d.contrasena) !== Boolean(d.id_token_google));

export const reautenticarWebControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = reautenticarWebSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const cookies = extraerCookies(req.header('cookie'));
    res.status(200).json(
      await reautenticarWeb(cookies[COOKIE_SID_WEB], req.header('x-csrf-token'), {
        contrasena: parsed.data.contrasena,
        idTokenGoogle: parsed.data.id_token_google,
      }),
    );
  } catch (error) {
    next(error);
  }
};

const preparar2faAdminSchema = z
  .object({
    desafioToken: z.string().trim().min(10).max(512),
  })
  .strict();

const confirmar2faAdminSchema = z
  .object({
    desafioToken: z.string().trim().min(10).max(512),
    codigoTotp: z.string().trim().regex(/^\d{6}$/),
  })
  .strict();

const verificar2faAdminSchema = z
  .object({
    desafioToken: z.string().trim().min(10).max(512),
    codigoTotp: z.string().trim().regex(/^\d{6}$/).optional(),
    codigoRecuperacion: z.string().trim().min(6).max(32).optional(),
  })
  .strict()
  .refine((d) => Boolean(d.codigoTotp) !== Boolean(d.codigoRecuperacion));

export const preparar2faAdminControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = preparar2faAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    res.status(200).json(await prepararConfiguracionTotpAdmin(parsed.data.desafioToken));
  } catch (error) {
    next(error);
  }
};

export const confirmar2faAdminControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = confirmar2faAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const resultado = await confirmarConfiguracionTotpAdmin(
      parsed.data.desafioToken,
      parsed.data.codigoTotp,
    );
    res.clearCookie(COOKIE_PRE_WEB, { path: '/api/v1/web/auth' });
    res.cookie(COOKIE_SID_WEB, resultado.cookieValor, opcionesCookie('/api/v1', resultado.duracionMs));
    res.setHeader('X-CSRF-Token', resultado.tokenCsrf);
    res.status(200).json({
      usuario: resultado.usuario,
      tokenCsrf: resultado.tokenCsrf,
      expiraEn: resultado.expiraEn,
      codigosRecuperacion: resultado.codigosRecuperacion,
    });
  } catch (error) {
    next(error);
  }
};

export const verificar2faAdminControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = verificar2faAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new ErrorWebAuth('datos_invalidos'));
    return;
  }
  try {
    const resultado = await verificar2faAdmin(parsed.data.desafioToken, {
      codigoTotp: parsed.data.codigoTotp,
      codigoRecuperacion: parsed.data.codigoRecuperacion,
    });
    res.clearCookie(COOKIE_PRE_WEB, { path: '/api/v1/web/auth' });
    res.cookie(COOKIE_SID_WEB, resultado.cookieValor, opcionesCookie('/api/v1', resultado.duracionMs));
    res.setHeader('X-CSRF-Token', resultado.tokenCsrf);
    res.status(200).json({
      usuario: resultado.usuario,
      tokenCsrf: resultado.tokenCsrf,
      expiraEn: resultado.expiraEn,
    });
  } catch (error) {
    next(error);
  }
};
