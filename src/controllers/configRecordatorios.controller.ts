import type { NextFunction, Request, Response } from 'express';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import {
  actualizarConfigRecordatoriosSchema,
  registrarTokenPushSchema,
} from '../schemas/configRecordatorio.schema.js';
import {
  actualizarConfigRecordatorios as actualizarConfigServicio,
  obtenerConfigRecordatorios as obtenerConfigServicio,
  registrarTokenPushDispositivo,
} from '../services/configRecordatorios.service.js';

export const obtenerConfiguracion = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json({ configuracion: await obtenerConfigServicio(identidad.usuarioId) });
  } catch (error) {
    next(error);
  }
};

export const actualizarConfiguracion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const body = actualizarConfigRecordatoriosSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: [],
      },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json({
      configuracion: await actualizarConfigServicio(identidad.usuarioId, body.data),
    });
  } catch (error) {
    next(error);
  }
};

export const actualizarTokenPush = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const body = registrarTokenPushSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'El token push no es válido',
        detalles: [],
      },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    await registrarTokenPushDispositivo(
      identidad.usuarioId,
      identidad.dispositivoId,
      body.data.token_expo,
    );
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};
