import type { NextFunction, Request, Response } from 'express';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import {
  cancelarControlSchema,
  cerrarConciliacionSchema,
  compatibilidadMovilSchema,
  confirmarMovilSchema,
  confirmarWebSchema,
  devolverMovilSchema,
  importarMovimientosConciliacionSchema,
  importarMovimientosMovilSchema,
  reabrirConciliacionSchema,
  recuperarWebSchema,
  resolverMovimientoConciliacionSchema,
  responderMovilSchema,
  solicitarWebSchema,
} from '../schemas/controlOperaciones.schema.js';
import {
  cerrarConciliacion,
  importarMovimientosConciliacion,
  importarMovimientosDesdeMovilRecuperado,
  obtenerConciliacionActual,
  reabrirConciliacion,
  resolverMovimientoConciliacion,
} from '../services/conciliacionControl.service.js';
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
    const headerVersion = req.header('x-control-version');
    const versionHeaderNum =
      headerVersion && /^\d+$/.test(headerVersion.trim()) ? Number(headerVersion.trim()) : undefined;
    const versionEsperada = parsed.data.version_esperada ?? versionHeaderNum;
    res.status(200).json(
      await recuperarControlWeb(
        identidad.usuarioId,
        identidad.dispositivoId,
        parsed.data.solicitud_id,
        parsed.data.accion,
        {
          contrasena: parsed.data.contrasena,
          idTokenGoogle: parsed.data.id_token_google,
          reautenticacionToken: parsed.data.reautenticacion_token,
          versionEsperada,
          motivo: parsed.data.motivo,
        },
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

export const obtenerConciliacion = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (obtenerOrigenCanal(res) !== 'WEB') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la sesión web consulta conciliación');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(await obtenerConciliacionActual(identidad.usuarioId, identidad.dispositivoId));
  } catch (error) {
    next(error);
  }
};

export const importarConciliacion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = importarMovimientosConciliacionSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'WEB') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la sesión web importa movimientos');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await importarMovimientosConciliacion(
        identidad.usuarioId,
        identidad.dispositivoId,
        parsed.data.movimientos,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const importarConciliacionMovil = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = importarMovimientosMovilSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'MOVIL') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo el dispositivo móvil usa esta ruta');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await importarMovimientosDesdeMovilRecuperado(
        identidad.usuarioId,
        {
          contrasena: parsed.data.contrasena,
          idTokenGoogle: parsed.data.id_token_google,
        },
        parsed.data.movimientos,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const resolverConciliacion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const parsed = resolverMovimientoConciliacionSchema.safeParse(req.body);
  if (!parsed.success || !/^[0-9a-f-]{36}$/i.test(id)) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'WEB') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la sesión web resuelve conciliación');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await resolverMovimientoConciliacion(
        identidad.usuarioId,
        identidad.dispositivoId,
        id,
        parsed.data,
      ),
    );
  } catch (error) {
    next(error);
  }
};

export const cerrarConciliacionControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = cerrarConciliacionSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'WEB') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la sesión web cierra la conciliación');
    }
    const identidad = obtenerIdentidadAcceso(res);
    const headerVersion = req.header('x-control-version');
    const versionHeaderNum =
      headerVersion && /^\d+$/.test(headerVersion.trim()) ? Number(headerVersion.trim()) : undefined;
    res.status(200).json(
      await cerrarConciliacion(identidad.usuarioId, identidad.dispositivoId, {
        ...parsed.data,
        version_esperada: parsed.data.version_esperada ?? versionHeaderNum,
      }),
    );
  } catch (error) {
    next(error);
  }
};

export const reabrirConciliacionControlador = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = reabrirConciliacionSchema.safeParse(req.body);
  if (!parsed.success) return responderDatosInvalidos(res);
  try {
    if (obtenerOrigenCanal(res) !== 'WEB') {
      throw new ErrorControlOperaciones('canal_no_autorizado', 'Solo la sesión web reabre la conciliación');
    }
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(
      await reabrirConciliacion(identidad.usuarioId, identidad.dispositivoId, parsed.data.motivo),
    );
  } catch (error) {
    next(error);
  }
};
