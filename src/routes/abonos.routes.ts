import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';

import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
  obtenerIdentidadAcceso,
} from '../middleware/auth.middleware.js';
import { Abono } from '../models/abono.model.js';
import {
  eliminarObjetoR2,
  subirComprobanteAbonoR2,
} from '../services/almacenamientoR2.service.js';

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

export const crearAbonosRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.put('/:id/comprobante', express.json({ limit: '4mb' }), subirComprobante);
  return router;
};
