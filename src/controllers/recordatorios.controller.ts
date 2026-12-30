import type { NextFunction, Request, Response } from 'express';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import {
  crearRecordatorioSchema,
  cuotaIdParamsSchema,
} from '../schemas/recordatorio.schema.js';
import { validarSaldoVerificadoParaEnvio } from '../services/controlOperaciones.service.js';
import {
  listarRecordatoriosPorCuota as listarServicio,
  registrarRecordatorioWhatsapp as registrarServicio,
} from '../services/recordatorios.service.js';

export const registrarRecordatorio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const body = crearRecordatorioSchema.safeParse(req.body);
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
    await validarSaldoVerificadoParaEnvio(identidad.usuarioId);
    const recordatorio = await registrarServicio(identidad.usuarioId, body.data.cuota_id);
    res.status(201).json({ recordatorio });
  } catch (error) {
    next(error);
  }
};

export const listarRecordatoriosCuota = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const params = cuotaIdParamsSchema.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'El identificador de cuota no es válido',
        detalles: [],
      },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const recordatorios = await listarServicio(identidad.usuarioId, params.data.id);
    res.status(200).json({ recordatorios });
  } catch (error) {
    next(error);
  }
};
