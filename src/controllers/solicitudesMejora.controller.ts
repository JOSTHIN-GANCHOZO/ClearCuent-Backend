import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';

import {
  actualizarEstadoSolicitudSchema,
  crearSolicitudSchema,
  listarSolicitudesAdminQuerySchema,
} from '../schemas/solicitudMejora.schema.js';
import {
  actualizarEstadoSolicitudAdmin,
  crearSolicitud,
  ErrorSolicitudMejora,
  listarMisSolicitudes,
  listarSolicitudesAdmin,
} from '../services/solicitudesMejora.service.js';

const idSchema = z.string().uuid();

export const listarPropias = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { usuarioId } = obtenerIdentidadAcceso(res);
    const resultado = await listarMisSolicitudes(usuarioId);
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
};

export const crearPropia = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const parsed = crearSolicitudSchema.safeParse(req.body);
    if (!parsed.success) {
      next(new ErrorSolicitudMejora('datos_invalidos'));
      return;
    }
    const { usuarioId } = obtenerIdentidadAcceso(res);
    const resultado = await crearSolicitud(usuarioId, parsed.data);
    res.status(201).json(resultado);
  } catch (error) {
    next(error);
  }
};

export const listarAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const parsed = listarSolicitudesAdminQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(new ErrorSolicitudMejora('datos_invalidos'));
      return;
    }
    const resultado = await listarSolicitudesAdmin(parsed.data);
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
};

export const actualizarEstadoAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const idValido = idSchema.safeParse(req.params.id);
    if (!idValido.success) {
      next(new ErrorSolicitudMejora('datos_invalidos'));
      return;
    }
    const parsed = actualizarEstadoSolicitudSchema.safeParse(req.body);
    if (!parsed.success) {
      next(new ErrorSolicitudMejora('datos_invalidos'));
      return;
    }
    const resultado = await actualizarEstadoSolicitudAdmin(idValido.data, parsed.data);
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
};
