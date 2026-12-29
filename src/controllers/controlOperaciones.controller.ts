import type { NextFunction, Request, Response } from 'express';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import {
  cancelarControlSchema,
  compatibilidadMovilSchema,
  confirmarMovilSchema,
  confirmarWebSchema,
  devolverMovilSchema,
  recuperarWebSchema,
  responderMovilSchema,
  solicitarWebSchema,
} from '../schemas/controlOperaciones.schema.js';
import {
  cancelarSolicitudControl,
  confirmarControlMovil,
  confirmarTraspasoWeb,
  devolverControlAMovil,
  ErrorControlOperaciones,
  obtenerEstadoControl,
  recuperarControlWeb,
  registrarCompatibilidadMovil,
  responderSolicitudMovil,
  solicitarControlWeb,
} from '../services/controlOperaciones.service.js';

const obtenerOrigenCanal = (res: Response): 'WEB' | 'MOVIL' =>
  res.locals.origenCanal === 'WEB' ? 'WEB' : 'MOVIL';

const responderDatosInvalidos = (res: Response): void => {
  res.status(400).json({
    error: { codigo: 'datos_invalidos', mensaje: 'Los datos enviados no son válidos', detalles: [] },
  });
};

export const estadoControl = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const canal = obtenerOrigenCanal(res);
    const sesionWebId = canal === 'WEB' ? identidad.dispositivoId : null;
    res.status(200).json(await obtenerEstadoControl(identidad.usuarioId, sesionWebId));
  } catch (error) {
    next(error);
  }
};

export const solicitarWeb = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = solicitarWebSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'WEB') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la sesión web puede solicitar el control');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await solicitarControlWeb(
        identidad.usuarioId,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
        parsed.data.version_esperada,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const responderMovil = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = responderMovilSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'MOVIL') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la app móvil vinculada puede responder');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await responderSolicitudMovil(
        identidad.usuarioId,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
        parsed.data.accion,
        parsed.data.ultima_sync_en,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const confirmarWeb = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = confirmarWebSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const canal = obtenerOrigenCanal(res);
    res.status(200).json(
      await confirmarTraspasoWeb(
        identidad.usuarioId,
        canal,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
        parsed.data.ultima_sync_en,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const cancelarControl = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = cancelarControlSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const canal = obtenerOrigenCanal(res);
    res.status(200).json(
      await cancelarSolicitudControl(
        identidad.usuarioId,
        canal,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const devolverMovil = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = devolverMovilSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const canal = obtenerOrigenCanal(res);
    res.status(200).json(
      await devolverControlAMovil(
        identidad.usuarioId,
        canal,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const confirmarMovil = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = confirmarMovilSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'MOVIL') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la app móvil puede activar el control local');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await confirmarControlMovil(
        identidad.usuarioId,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
        parsed.data.cursor_alcanzado,
        parsed.data.ultima_sync_en,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const recuperarWeb = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = recuperarWebSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'WEB') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la sesión web puede ejecutar recuperación');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await recuperarControlWeb(
        identidad.usuarioId,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
        parsed.data.accion,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const compatibilidadMovil = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = compatibilidadMovilSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'MOVIL') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la app móvil reporta compatibilidad');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await registrarCompatibilidadMovil(
        identidad.usuarioId,
        identidad.dispositivoId,
        parsed.data.compatible,
      ),
    );
  } catch (error) {
    next(error);
  }
};
