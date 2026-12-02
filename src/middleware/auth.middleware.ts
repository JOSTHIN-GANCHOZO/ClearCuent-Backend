import type { NextFunction, Request, Response } from 'express';

import { tokenRenovacionHeaderSchema } from '../schemas/auth.schema.js';
import { ErrorAuth, validarSesionAccesoActiva } from '../services/auth.service.js';
import {
  verificarTokenAcceso,
  verificarTokenAccesoLogout,
  type ClaimsTokenAcceso,
} from '../services/tokens.service.js';
import type { RolUsuario } from '../models/usuario.model.js';

interface AuthLocals {
  identidad?: ClaimsTokenAcceso;
}

// Enmienda A3/RF-05: la identidad procede exclusivamente del access firmado.
export const autenticarTokenAcceso = async (
  req: Request,
  res: Response<unknown, AuthLocals>,
  next: NextFunction,
): Promise<void> => {
  const encabezado = tokenRenovacionHeaderSchema.safeParse(req.header('authorization'));
  if (!encabezado.success) {
    next(new ErrorAuth('token_invalido'));
    return;
  }

  const verificacion = await verificarTokenAcceso(encabezado.data);
  if (!verificacion.valido) {
    next(new ErrorAuth(verificacion.causa === 'vencido' ? 'token_vencido' : 'token_invalido'));
    return;
  }

  res.locals.identidad = verificacion.claims;
  next();
};

// RF-04 CA1: solo logout puede autenticar un access expirado con firma y claims válidos.
export const autenticarTokenAccesoLogout = async (
  req: Request,
  res: Response<unknown, AuthLocals>,
  next: NextFunction,
): Promise<void> => {
  const encabezado = tokenRenovacionHeaderSchema.safeParse(req.header('authorization'));
  if (!encabezado.success) {
    next(new ErrorAuth('token_invalido'));
    return;
  }

  const verificacion = await verificarTokenAccesoLogout(encabezado.data);
  if (!verificacion.valido) {
    next(new ErrorAuth('token_invalido'));
    return;
  }

  res.locals.identidad = verificacion.claims;
  next();
};

// RNF-17: cada ruta protegida declara su rol y deniega los demás por defecto.
export const exigirRol =
  (rolRequerido: RolUsuario) =>
  (_req: Request, res: Response<unknown, AuthLocals>, next: NextFunction): void => {
    if (res.locals.identidad?.rol !== rolRequerido) {
      next(new ErrorAuth('acceso_denegado'));
      return;
    }
    next();
  };

// RF-04 CA1/RF-05: se aplica después del rol para conservar la denegación 403 contractual.
export const exigirSesionAccesoActiva = async (
  _req: Request,
  res: Response<unknown, AuthLocals>,
  next: NextFunction,
): Promise<void> => {
  const identidad = res.locals.identidad;
  if (!identidad) {
    next(new ErrorAuth('token_invalido'));
    return;
  }
  try {
    await validarSesionAccesoActiva(identidad);
    next();
  } catch (error) {
    next(error);
  }
};

export const obtenerIdentidadAcceso = (res: Response<unknown, AuthLocals>): ClaimsTokenAcceso => {
  const identidad = res.locals.identidad;
  if (!identidad) {
    throw new ErrorAuth('token_invalido');
  }
  return identidad;
};
