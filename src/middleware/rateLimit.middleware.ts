import type { Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';

const responderLimite = (_req: Request, res: Response): void => {
  res.status(429).json({
    error: {
      codigo: 'limite_solicitudes',
      mensaje: 'Demasiadas solicitudes. Intenta nuevamente más tarde',
      detalles: [],
    },
  });
};

const opcionesComunes = {
  standardHeaders: 'draft-8' as const,
  legacyHeaders: false,
  handler: responderLimite,
};

export const crearLimiteGlobal = () =>
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, ...opcionesComunes });

export const crearLimiteAuth = () =>
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, ...opcionesComunes });

export const crearLimiteLogin = () =>
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, ...opcionesComunes });
