import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { esProduccion } from '../config/entorno.js';
import {
  cerrarSesionWeb,
  crearContextoPreAuth,
  ErrorWebAuth,
  extraerCookies,
  loginWeb,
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
