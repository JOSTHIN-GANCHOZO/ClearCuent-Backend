import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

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
