import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import { extraerContextoControl } from '../middleware/webAuth.middleware.js';
import {
  anularAbonoComercioWeb,
  crearClienteComercioWeb,
  crearEgresoComercioWeb,
  ErrorComercioWeb,
  listarClientesComercioWebPaginado,
  listarEgresosComercioWebPaginado,
  listarVentasComercioWebPaginado,
  obtenerDetalleClienteComercioWeb,
  obtenerDetalleVentaComercioWeb,
  obtenerResumenComercioWeb,
} from '../services/webComercio.service.js';

const uuidSchema = z.string().uuid();

const crearClienteWebSchema = z
  .object({
    nombre: z
      .string({ message: 'El nombre es obligatorio' })
      .trim()
      .min(1, 'El nombre es obligatorio')
      .max(120, 'El nombre no puede superar 120 caracteres')
      .refine((v) => !/\d/.test(v), 'El nombre no debe contener números'),
    telefono: z
      .string({ message: 'El teléfono es obligatorio' })
      .trim()
      .min(7, 'Ingresa un teléfono válido (mínimo 7 dígitos)')
      .max(32, 'El teléfono no puede superar 32 caracteres')
      .regex(/^\+?[0-9\s()-]{7,32}$/, 'El teléfono solo admite números y símbolos +, -, ( )'),
    direccion: z
      .string()
      .trim()
      .min(1, 'La dirección no puede estar vacía')
      .max(300, 'La dirección no puede superar 300 caracteres')
      .nullable()
      .optional(),
    notas: z
      .string()
      .trim()
      .min(1, 'Las notas no pueden estar vacías')
      .max(1000, 'Las notas no pueden superar 1000 caracteres')
      .nullable()
      .optional(),
    recordatoriosActivos: z.boolean().optional(),
    limiteCredito: z
      .number({ message: 'El límite de crédito debe ser numérico en centavos' })
      .int('El límite de crédito debe expresarse en centavos enteros')
      .min(0, 'El límite de crédito no puede ser negativo')
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .optional(),
  })
  .strict();

const crearEgresoWebSchema = z
  .object({
    tipo: z.enum(['gasto', 'inversion'], { message: 'El tipo debe ser gasto o inversion' }),
    concepto: z
      .string({ message: 'El concepto es obligatorio' })
      .trim()
      .min(1, 'El concepto es obligatorio')
      .max(160, 'El concepto no puede superar 160 caracteres'),
    monto: z
      .number({ message: 'El monto debe ser numérico en centavos' })
      .int('El monto debe expresarse en centavos enteros')
      .positive('El monto debe ser mayor a cero')
      .max(Number.MAX_SAFE_INTEGER),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato YYYY-MM-DD'),
  })
  .strict();

const ventasQuerySchema = z.object({
  estado: z.enum(['todas', 'pagada', 'abonada', 'pendiente', 'vencida', 'anulada']).optional(),
  modalidad: z.enum(['contado', 'credito']).optional(),
  pagina: z.coerce.number().int().min(1).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(),
});

const egresosQuerySchema = z.object({
  tipo: z.enum(['gasto', 'inversion']).optional(),
  pagina: z.coerce.number().int().min(1).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(),
});

const clientesQuerySchema = z.object({
  busqueda: z.string().trim().max(120).optional(),
  pagina: z.coerce.number().int().min(1).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(),
});

const responderErrorValidacion = (res: Response, parsed: z.ZodSafeParseError<unknown>) => {
  res.status(400).json({
    error: {
      codigo: 'datos_invalidos',
      mensaje: parsed.error.issues[0]?.message ?? 'Los datos enviados no son válidos',
      detalles: parsed.error.issues.map((i) => ({
        campo: i.path.join('.') || 'general',
        mensaje: i.message,
      })),
    },
  });
};

export const obtenerResumenComercio = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const resumen = await obtenerResumenComercioWeb(identidad.usuarioId);
    res.status(200).json(resumen);
  } catch (error) {
    next(error);
  }
};

export const listarClientesComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = clientesQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    responderErrorValidacion(res, parsed);
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const resultado = await listarClientesComercioWebPaginado(identidad.usuarioId, parsed.data);
    res.status(200).json(
      parsed.data.pagina !== undefined || parsed.data.limite !== undefined
        ? resultado
        : { clientes: resultado.clientes },
    );
  } catch (error) {
    next(error);
  }
};

export const crearClienteComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = crearClienteWebSchema.safeParse(req.body);
  if (!parsed.success) {
    responderErrorValidacion(res, parsed);
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const cliente = await crearClienteComercioWeb(identidad.usuarioId, parsed.data);
    res.status(201).json({ cliente });
  } catch (error) {
    next(error);
  }
};

export const obtenerDetalleClienteComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({
      error: { codigo: 'datos_invalidos', mensaje: 'Identificador de cliente inválido', detalles: [] },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const detalle = await obtenerDetalleClienteComercioWeb(identidad.usuarioId, idParsed.data);
    if (!detalle) {
      res.status(404).json({
        error: { codigo: 'registro_inexistente', mensaje: 'El cliente no existe', detalles: [] },
      });
      return;
    }
    res.status(200).json(detalle);
  } catch (error) {
    next(error);
  }
};

export const listarVentasComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = ventasQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    responderErrorValidacion(res, parsed);
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const resultado = await listarVentasComercioWebPaginado(identidad.usuarioId, parsed.data);
    res.status(200).json(
      parsed.data.pagina !== undefined || parsed.data.limite !== undefined
        ? resultado
        : { ventas: resultado.ventas },
    );
  } catch (error) {
    next(error);
  }
};

export const obtenerDetalleVentaComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({
      error: { codigo: 'datos_invalidos', mensaje: 'El identificador de venta no es válido', detalles: [] },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const venta = await obtenerDetalleVentaComercioWeb(identidad.usuarioId, idParsed.data);
    if (!venta) {
      res.status(404).json({
        error: { codigo: 'venta_no_disponible', mensaje: 'La venta no está disponible', detalles: [] },
      });
      return;
    }
    res.status(200).json({ venta });
  } catch (error) {
    next(error);
  }
};

export const listarEgresosComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = egresosQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    responderErrorValidacion(res, parsed);
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const resultado = await listarEgresosComercioWebPaginado(identidad.usuarioId, parsed.data);
    res.status(200).json(
      parsed.data.pagina !== undefined || parsed.data.limite !== undefined
        ? resultado
        : { egresos: resultado.egresos },
    );
  } catch (error) {
    next(error);
  }
};

export const crearEgresoComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const parsed = crearEgresoWebSchema.safeParse(req.body);
  if (!parsed.success) {
    responderErrorValidacion(res, parsed);
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const contextoControl = extraerContextoControl(req, res);
    const egreso = await crearEgresoComercioWeb(identidad.usuarioId, parsed.data, contextoControl);
    res.status(201).json({ egreso });
  } catch (error) {
    next(error);
  }
};

const anularAbonoBodySchema = z
  .object({
    motivo: z.string().trim().min(3).max(250),
  })
  .strict();

export const anularAbonoComercio = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  const bodyParsed = anularAbonoBodySchema.safeParse(req.body);
  if (!idParsed.success || !bodyParsed.success) {
    res.status(400).json({
      error: { codigo: 'datos_invalidos', mensaje: 'Los datos de anulación no son válidos', detalles: [] },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const contextoControl = extraerContextoControl(req, res);
    const venta = await anularAbonoComercioWeb(
      identidad.usuarioId,
      idParsed.data,
      bodyParsed.data.motivo,
      contextoControl,
    );
    res.status(200).json({ venta });
  } catch (error) {
    if (error instanceof ErrorComercioWeb) {
      res.status(error.estadoHttp).json({
        error: { codigo: error.codigo, mensaje: error.mensaje, detalles: [] },
      });
      return;
    }
    next(error);
  }
};
