import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';

import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
  obtenerIdentidadAcceso,
} from '../middleware/auth.middleware.js';
import { COOKIE_SID_WEB } from '../controllers/webAuth.controller.js';
import { Abono } from '../models/abono.model.js';
import {
  eliminarObjetoR2,
  leerComprobanteAbonoR2,
  subirComprobanteAbonoR2,
} from '../services/almacenamientoR2.service.js';
import { extraerCookies, verificarSesionWeb } from '../services/webAuth.service.js';

const uuidSchema = z.string().uuid();
const subirComprobanteSchema = z.object({
  mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  contenido_base64: z.string().min(10).max(3_200_000),
});

const subirComprobante = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  const bodyParsed = subirComprobanteSchema.safeParse(req.body);
  if (!idParsed.success || !bodyParsed.success) {
    res.status(400).json({
      error: { codigo: 'datos_invalidos', mensaje: 'El comprobante no es válido', detalles: [] },
    });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const abono = await Abono.findOne({
      where: { id: idParsed.data, usuarioId: identidad.usuarioId },
    });
    if (!abono || abono.metodoPago !== 'transferencia') {
      res.status(404).json({
        error: { codigo: 'abono_no_disponible', mensaje: 'Abono no disponible', detalles: [] },
      });
      return;
    }

    const limpio = bodyParsed.data.contenido_base64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(limpio, 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({
        error: {
          codigo: 'imagen_demasiado_grande',
          mensaje: 'La imagen supera el límite de 2 MB',
          detalles: [],
        },
      });
      return;
    }

    const { clave, url } = await subirComprobanteAbonoR2(
      identidad.usuarioId,
      abono.id,
      bodyParsed.data.mime_type,
      buffer,
    );
    const claveAnterior = abono.comprobanteImagenClave;
    abono.comprobanteImagenClave = clave;
    abono.comprobanteImagenUrl = url;
    abono.actualizadoEn = new Date();
    await abono.save();

    if (claveAnterior && claveAnterior !== clave) {
      await eliminarObjetoR2(claveAnterior);
    }

    res.status(200).json({
      abono: {
        id: abono.id,
        comprobante_imagen_url: abono.comprobanteImagenUrl,
      },
    });
  } catch (error) {
    next(error);
  }
};

const ejecutarMiddleware = (
  middleware: (req: Request, res: Response, next: NextFunction) => void | Promise<void>,
  req: Request,
  res: Response,
): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    void Promise.resolve(
      middleware(req, res, (err?: unknown) => {
        if (err !== undefined && err !== null) {
          reject(err instanceof Error ? err : new Error('error_middleware'));
          return;
        }
        resolve();
      }),
    ).catch((err: unknown) => {
      reject(err instanceof Error ? err : new Error('error_middleware'));
    });
  });

const obtenerComprobanteImagen = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const idParsed = uuidSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({
      error: { codigo: 'datos_invalidos', mensaje: 'Identificador inválido', detalles: [] },
    });
    return;
  }

  try {
    let usuarioId: string | null = null;
    if (req.header('authorization')) {
      await ejecutarMiddleware(autenticarTokenAcceso, req, res);
      await ejecutarMiddleware(exigirRol('MERCHANT'), req, res);
      await ejecutarMiddleware(exigirSesionAccesoActiva, req, res);
      usuarioId = obtenerIdentidadAcceso(res).usuarioId;
    } else {
      const cookies = extraerCookies(req.header('cookie'));
      const sesion = await verificarSesionWeb(cookies[COOKIE_SID_WEB], 'MERCHANT');
      usuarioId = sesion.usuarioId;
    }

    const abono = await Abono.findOne({
      where: { id: idParsed.data, usuarioId },
    });
    if (!abono || !abono.comprobanteImagenClave) {
      res.status(404).json({
        error: { codigo: 'abono_no_disponible', mensaje: 'Comprobante no disponible', detalles: [] },
      });
      return;
    }

    const archivo = await leerComprobanteAbonoR2(abono.comprobanteImagenClave);
    if (!archivo) {
      res.status(404).json({
        error: { codigo: 'abono_no_disponible', mensaje: 'Comprobante no disponible', detalles: [] },
      });
      return;
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', archivo.mimeType);
    res.status(200).send(archivo.contenido);
  } catch (error) {
    next(error);
  }
};

export const crearAbonosRouter = (): Router => {
  const router = Router();
  router.get('/:id/comprobante-imagen', obtenerComprobanteImagen);
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.put('/:id/comprobante', express.json({ limit: '4mb' }), subirComprobante);
  return router;
};
