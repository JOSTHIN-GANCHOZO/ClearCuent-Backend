import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';

import { crearHmacCorreo } from '../utils/verificacionCorreo.js';

// Contrato Incremento A: toda respuesta 429 incluye Retry-After.
const responderLimite = (
  req: Request,
  res: Response,
  _next: NextFunction,
  opciones: Options,
): void => {
  const reinicio = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const segundos = reinicio
    ? Math.max(1, Math.ceil((reinicio.getTime() - Date.now()) / 1000))
    : Math.ceil(opciones.windowMs / 1000);
  res.setHeader('Retry-After', String(segundos));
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

// RF-01: 5 registros por hora y dirección IP (contrato Incremento A).
export const crearLimiteRegistro = () =>
  rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, ...opcionesComunes });

export const crearLimiteLogin = () =>
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, ...opcionesComunes });

// AM-48/RF-01 CA6: los límites por correo usan su HMAC, nunca el correo legible como clave.
const claveCorreo = (req: Request): string => {
  const cuerpo = req.body as { correo?: unknown } | undefined;
  if (typeof cuerpo?.correo === 'string' && cuerpo.correo.length > 0) {
    try {
      return `correo:${crearHmacCorreo(cuerpo.correo)}`;
    } catch {
      // Sin secreto configurado se conserva una clave estable por IP; el servicio responderá 503.
    }
  }
  return ipKeyGenerator(req.ip ?? 'desconocida');
};

export const crearLimiteVerificacionCorreo = () =>
  rateLimit({
    windowMs: 60 * 1000,
    limit: 1,
    keyGenerator: claveCorreo,
    ...opcionesComunes,
  });

export const crearLimiteVerificacionCorreoHora = () =>
  rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    keyGenerator: claveCorreo,
    ...opcionesComunes,
  });
