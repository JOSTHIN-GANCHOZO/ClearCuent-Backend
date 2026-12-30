import type { NextFunction, Request, Response } from 'express';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import { extraerContextoControl } from '../middleware/webAuth.middleware.js';
import { editarEgresoSchema, egresoIdParamsSchema } from '../schemas/egreso.schema.js';
import { editarEgreso as editarEgresoServicio } from '../services/egresos.service.js';

// RF-30: PATCH /api/v1/egresos/:id (solo online).
export const editarEgreso = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const params = egresoIdParamsSchema.safeParse(req.params);
  const body = editarEgresoSchema.safeParse(req.body);
  if (!params.success || !body.success) {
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
    const contextoControl = extraerContextoControl(req, res);
    res.status(200).json({
      egreso: await editarEgresoServicio(identidad.usuarioId, params.data.id, body.data, contextoControl),
    });
  } catch (error) {
    next(error);
  }
};
