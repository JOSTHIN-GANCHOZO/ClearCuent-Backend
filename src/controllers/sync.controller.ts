import type { NextFunction, Request, Response } from 'express';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import { cambiosSyncSchema, pushSyncSchema } from '../schemas/sync.schema.js';
import { obtenerCambiosClientes, pushClientes } from '../services/sync.service.js';

const responderError = (res: Response, codigo: string, mensaje: string): void => {
  res.status(400).json({ error: { codigo, mensaje, detalles: [] } });
};

const versionEnviada = (valor: unknown): boolean => valor !== undefined && valor !== 1;

export const push = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const validacion = pushSyncSchema.safeParse(req.body);
  if (!validacion.success) {
    console.warn(
      '[sync/push] lote_invalido:',
      validacion.error.issues.map((i) => i.path.join('.') || i.code).join(', '),
    );
    if (versionEnviada((req.body as { version_contrato?: unknown } | undefined)?.version_contrato)) {
      return responderError(res, 'version_no_soportada', 'La versión del contrato no está soportada');
    }
    return responderError(res, 'lote_invalido', 'El lote de sincronización no es válido');
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const respuesta = await pushClientes(identidad.usuarioId, identidad.dispositivoId, validacion.data);
    for (const item of respuesta.resultados) {
      if (item.resultado === 'rechazada' || item.resultado === 'reintentar') {
        console.warn('[sync/push]', item.resultado, item.codigo, item.motivo);
      }
    }
    res.status(200).json(respuesta);
  } catch (error) { next(error); }
};

export const cambios = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const validacion = cambiosSyncSchema.safeParse(req.query);
  if (!validacion.success) {
    if (req.query.version_contrato !== undefined && req.query.version_contrato !== '1') {
      return responderError(res, 'version_no_soportada', 'La versión del contrato no está soportada');
    }
    return responderError(res, 'datos_invalidos', 'Los datos enviados no son válidos');
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    res.status(200).json(await obtenerCambiosClientes(identidad.usuarioId, validacion.data.desde, validacion.data.limite));
  } catch (error) { next(error); }
};
