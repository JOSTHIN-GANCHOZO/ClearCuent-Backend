import type { NextFunction, Request, Response } from 'express';

import { loginSchema } from '../schemas/auth.schema.js';
import { autenticar } from '../services/auth.service.js';

const detallesValidacion = (issues: ReturnType<typeof loginSchema.safeParse>['error']) =>
  issues?.issues.map((issue) => ({
    campo: issue.path.join('.'),
    codigo: issue.code,
    mensaje: issue.message,
  })) ?? [];

export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const validacion = loginSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    const datos = await autenticar(validacion.data);
    res.status(200).json({ datos });
  } catch (error) {
    next(error);
  }
};
