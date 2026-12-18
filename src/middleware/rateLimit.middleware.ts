import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';

import { crearHmacCorreo } from '../utils/verificacionCorreo.js';
import {
  crearHmacComprobanteRecuperacion,
  crearHmacCorreoRecuperacion,
} from '../utils/recuperacionContrasena.js';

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

const responderLimiteRecuperacion = (res: Response, segundos: number): void => {
  res.setHeader('Retry-After', String(Math.max(1, Math.ceil(segundos))));
  res.status(429).json({
    error: {
      codigo: 'limite_solicitudes',
      mensaje: 'Demasiadas solicitudes. Intenta nuevamente más tarde',
      detalles: [],
    },
  });
};

export const crearLimiteGlobal = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: process.env.NODE_ENV === 'test' ? 100 : 1200,
    ...opcionesComunes,
  });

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

// RF-03/RNF-04: la clave no conserva ni expone el correo legible.
const claveCorreoRecuperacion = (req: Request): string => {
  const cuerpo = req.body as { correo?: unknown } | undefined;
  if (typeof cuerpo?.correo === 'string' && cuerpo.correo.length > 0) {
    try {
      return `recuperacion:${crearHmacCorreoRecuperacion(cuerpo.correo)}`;
    } catch {
      // El arranque valida el secreto; esta reserva mantiene una clave opaca por IP.
    }
  }
  return ipKeyGenerator(req.ip ?? 'desconocida');
};

// RF-03: ventana deslizante para garantizar 60 s reales entre solicitudes y 5 en cualquier hora.
export const crearLimiteSolicitudRecuperacion = (): RequestHandler => {
  const solicitudesPorClave = new Map<string, number[]>();
  const unaHoraMs = 60 * 60 * 1000;
  const esperaMinimaMs = 60 * 1000;
  let ultimaLimpieza = Date.now();

  return (req, res, next): void => {
    const ahora = Date.now();
    if (ahora - ultimaLimpieza >= unaHoraMs) {
      for (const [claveExistente, instantes] of solicitudesPorClave) {
        const vigentes = instantes.filter((instante) => ahora - instante < unaHoraMs);
        if (vigentes.length === 0) solicitudesPorClave.delete(claveExistente);
        else solicitudesPorClave.set(claveExistente, vigentes);
      }
      ultimaLimpieza = ahora;
    }
    const clave = claveCorreoRecuperacion(req);
    const solicitudes = (solicitudesPorClave.get(clave) ?? []).filter(
      (instante) => ahora - instante < unaHoraMs,
    );
    const ultima = solicitudes.at(-1);
    if (ultima !== undefined && ahora - ultima < esperaMinimaMs) {
      solicitudesPorClave.set(clave, solicitudes);
      responderLimiteRecuperacion(res, (esperaMinimaMs - (ahora - ultima)) / 1000);
      return;
    }
    if (solicitudes.length >= 5) {
      solicitudesPorClave.set(clave, solicitudes);
      const primera = solicitudes[0] ?? ahora;
      responderLimiteRecuperacion(res, (unaHoraMs - (ahora - primera)) / 1000);
      return;
    }
    solicitudes.push(ahora);
    solicitudesPorClave.set(clave, solicitudes);
    next();
  };
};

export const crearLimiteRestablecimientoIp = () =>
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, ...opcionesComunes });

export const crearLimiteConfirmacionRecuperacionCorreo = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator: claveCorreoRecuperacion,
    ...opcionesComunes,
  });

// RF-03/RNF-04: el limitador no conserva el comprobante legible.
const claveComprobanteRecuperacion = (req: Request): string => {
  const cuerpo = req.body as { comprobanteRecuperacion?: unknown } | undefined;
  if (
    typeof cuerpo?.comprobanteRecuperacion === 'string' &&
    cuerpo.comprobanteRecuperacion.length > 0
  ) {
    try {
      return `comprobante:${crearHmacComprobanteRecuperacion(cuerpo.comprobanteRecuperacion)}`;
    } catch {
      // El arranque valida el secreto; esta reserva mantiene una clave opaca por IP.
    }
  }
  return ipKeyGenerator(req.ip ?? 'desconocida');
};

export const crearLimiteRestablecimientoComprobante = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    keyGenerator: claveComprobanteRecuperacion,
    ...opcionesComunes,
  });
