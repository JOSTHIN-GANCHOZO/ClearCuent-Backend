import type { NextFunction, Request, Response } from 'express';

import { esProduccion } from '../config/entorno.js';

export const exigirHttps = (req: Request, res: Response, next: NextFunction): void => {
  if (esProduccion() && !req.secure) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Se requiere una conexión HTTPS',
        detalles: [],
      },
    });
    return;
  }

  next();
};
