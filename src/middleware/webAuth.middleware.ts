import type { NextFunction, Request, Response } from 'express';

import { COOKIE_SID_WEB } from '../controllers/webAuth.controller.js';
import type { RolUsuario } from '../models/usuario.model.js';
import { ErrorWebAuth, extraerCookies, verificarSesionWeb } from '../services/webAuth.service.js';
import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
  obtenerIdentidadAcceso,
} from './auth.middleware.js';
import type { ContextoControlMutacion } from '../services/controlOperaciones.service.js';

const METODOS_MUTABLES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const autenticarSesionWeb =
  (rolRequerido: RolUsuario) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const cookies = extraerCookies(req.header('cookie'));
      const exigirCsrf = METODOS_MUTABLES.has(req.method.toUpperCase());
      const sesion = await verificarSesionWeb(
        cookies[COOKIE_SID_WEB],
        req.header('x-csrf-token'),
        exigirCsrf,
      );
      if (sesion.rol !== rolRequerido) {
        next(new ErrorWebAuth('acceso_denegado'));
        return;
      }
      res.locals.identidad = {
        usuarioId: sesion.usuarioId,
        dispositivoId: sesion.sesionId,
        sesionId: sesion.sesionId,
        rol: sesion.rol,
      };
      res.locals.origenCanal = 'WEB';
      next();
    } catch (error) {
      next(error);
    }
  };

const autenticarMerchantWeb = autenticarSesionWeb('MERCHANT');
const exigirRolMerchant = exigirRol('MERCHANT');

export const autenticarTokenOWebMerchant = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const tieneBearer = Boolean(req.header('authorization'));
  if (!tieneBearer) {
    const cookies = extraerCookies(req.header('cookie'));
    if (cookies[COOKIE_SID_WEB]) {
      await autenticarMerchantWeb(req, res, next);
      return;
    }
  }

  await autenticarTokenAcceso(req, res, (errToken?: unknown) => {
    if (errToken) {
      next(errToken);
      return;
    }
    exigirRolMerchant(req, res, (errRol?: unknown) => {
      if (errRol) {
        next(errRol);
        return;
      }
      res.locals.origenCanal = 'MOVIL';
      void exigirSesionAccesoActiva(req, res, next);
    });
  });
};

export const extraerContextoControl = (req: Request, res: Response): ContextoControlMutacion => {
  const identidad = obtenerIdentidadAcceso(res);
  const rawVersion = req.header('x-control-version');
  const parsed = rawVersion ? Number(rawVersion) : undefined;
  const versionEsperada =
    parsed !== undefined && Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  return {
    origenCanal: res.locals.origenCanal === 'WEB' ? 'WEB' : 'MOVIL',
    actorId: identidad.dispositivoId,
    versionEsperada,
  };
};
