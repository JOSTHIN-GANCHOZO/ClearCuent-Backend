import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import {
  listarEventosAuditoria,
  obtenerDetalleEventoAuditoria,
} from '../services/auditoria.service.js';
import {
  listarCuentasAdmin,
  obtenerEstadisticasRegistrosAdmin,
  obtenerMetricasPilotoAdmin,
  obtenerResumenAdmin,
} from '../services/admin.service.js';
import { ErrorWebAuth } from '../services/webAuth.service.js';

const estadisticasQuerySchema = z.object({
  periodo: z.enum(['diario', 'semanal', 'mensual']).default('diario'),
});

const cuentasQuerySchema = z.object({
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(100).default(20),
});

export const obtenerResumen = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const resultado = await obtenerResumenAdmin();
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
};

export const obtenerMetricasPiloto = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const resultado = await obtenerMetricasPilotoAdmin();
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
};

export const obtenerEstadisticasRegistros = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const query = estadisticasQuerySchema.safeParse(req.query);
    if (!query.success) {
      next(new ErrorWebAuth('datos_invalidos'));
      return;
    }

    const resultado = await obtenerEstadisticasRegistrosAdmin(query.data.periodo);
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
};

export const listarCuentas = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const query = cuentasQuerySchema.safeParse(req.query);
    if (!query.success) {
      next(new ErrorWebAuth('datos_invalidos'));
      return;
    }

    const resultado = await listarCuentasAdmin(query.data.pagina, query.data.limite);
    res.status(200).json(resultado);
  } catch (error) {
    next(error);
  }
};

const auditoriaQuerySchema = z.object({
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(100).default(20),
  actorRol: z.enum(['ADMIN', 'MERCHANT', 'SISTEMA']).optional(),
  accion: z.string().trim().min(1).max(64).optional(),
  entidad: z.string().trim().min(1).max(48).optional(),
  resultado: z.enum(['exito', 'fallo', 'bloqueado']).optional(),
  correlacionId: z.string().trim().min(1).max(64).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export const listarAuditoriaAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = auditoriaQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      error: { codigo: 'datos_invalidos', mensaje: 'Los filtros de auditoría no son válidos', detalles: [] },
    });
    return;
  }
  try {
    res.status(200).json(await listarEventosAuditoria(parsed.data));
  } catch (error) {
    next(error);
  }
};

export const obtenerAuditoriaAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    res.status(400).json({
      error: { codigo: 'datos_invalidos', mensaje: 'El identificador de evento no es válido', detalles: [] },
    });
    return;
  }
  try {
    const evento = await obtenerDetalleEventoAuditoria(id);
    if (!evento) {
      res.status(404).json({
        error: { codigo: 'evento_no_encontrado', mensaje: 'El evento no existe', detalles: [] },
      });
      return;
    }
    res.status(200).json({ evento });
  } catch (error) {
    next(error);
  }
};
