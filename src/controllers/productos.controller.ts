import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import { extraerContextoControl } from '../middleware/webAuth.middleware.js';
import {
  crearProductoSchema,
  editarProductoSchema,
  importarProductosSchema,
  listarProductosQuerySchema,
  subirImagenProductoSchema,
} from '../schemas/producto.schema.js';
import {
  crearProducto,
  editarProducto,
  eliminarProducto,
  importarProductos,
  listarProductos,
  listarProductosPaginado,
  quitarImagenProducto,
  subirImagenProducto,
} from '../services/productos.service.js';

const uuidSchema = z.string().uuid();

const mapearDetallesZod = (issues: z.ZodIssue[]) =>
  issues.map((issue) => ({
    campo: issue.path.join('.') || 'general',
    mensaje: issue.message,
  }));

export const listar = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = listarProductosQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: { codigo: 'datos_invalidos', mensaje: 'Consulta inválida', detalles: [] } });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    if (parsed.data.pagina !== undefined || parsed.data.limite !== undefined) {
      const resultado = await listarProductosPaginado(identidad.usuarioId, parsed.data);
      res.status(200).json(resultado);
      return;
    }
    const productos = await listarProductos(identidad.usuarioId, parsed.data);
    res.status(200).json({ productos });
  } catch (error) {
    next(error);
  }
};

export const crear = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = crearProductoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: parsed.error.issues[0]?.message ?? 'Los datos no son válidos',
        detalles: mapearDetallesZod(parsed.error.issues),
      },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const contextoControl = extraerContextoControl(req, res);
    const producto = await crearProducto(identidad.usuarioId, parsed.data, contextoControl);
    res.status(201).json({ producto });
  } catch (error) {
    next(error);
  }
};

export const importar = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const parsed = importarProductosSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: parsed.error.issues[0]?.message ?? 'Los datos no son válidos',
        detalles: mapearDetallesZod(parsed.error.issues),
      },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const contextoControl = extraerContextoControl(req, res);
    const productos = await importarProductos(identidad.usuarioId, parsed.data.productos, contextoControl);
    res.status(201).json({ productos, total_importados: productos.length });
  } catch (error) {
    next(error);
  }
};

export const editar = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  const bodyParsed = editarProductoSchema.safeParse(req.body);
  if (!idParsed.success || !bodyParsed.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: bodyParsed.success
          ? 'El identificador del producto no es válido'
          : (bodyParsed.error.issues[0]?.message ?? 'Los datos no son válidos'),
        detalles: bodyParsed.success ? [] : mapearDetallesZod(bodyParsed.error.issues),
      },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const contextoControl = extraerContextoControl(req, res);
    const producto = await editarProducto(identidad.usuarioId, idParsed.data, bodyParsed.data, contextoControl);
    res.status(200).json({ producto });
  } catch (error) {
    next(error);
  }
};

export const eliminar = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: { codigo: 'datos_invalidos', mensaje: 'El identificador no es válido', detalles: [] } });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    await eliminarProducto(identidad.usuarioId, idParsed.data);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const subirImagen = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  const bodyParsed = subirImagenProductoSchema.safeParse(req.body);
  if (!idParsed.success || !bodyParsed.success) {
    res.status(400).json({ error: { codigo: 'datos_invalidos', mensaje: 'La imagen no es válida', detalles: [] } });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const producto = await subirImagenProducto(
      identidad.usuarioId,
      idParsed.data,
      bodyParsed.data.mime_type,
      bodyParsed.data.contenido_base64,
    );
    res.status(200).json({ producto });
  } catch (error) {
    next(error);
  }
};

export const quitarImagen = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: { codigo: 'datos_invalidos', mensaje: 'El identificador no es válido', detalles: [] } });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const producto = await quitarImagenProducto(identidad.usuarioId, idParsed.data);
    res.status(200).json({ producto });
  } catch (error) {
    next(error);
  }
};
