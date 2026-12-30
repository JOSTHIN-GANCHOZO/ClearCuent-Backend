import type { NextFunction, Request, Response } from 'express';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import { extraerContextoControl } from '../middleware/webAuth.middleware.js';
import { clienteIdParamsSchema, editarClienteSchema } from '../schemas/cliente.schema.js';
import { editarCliente as editarClienteServicio } from '../services/clientes.service.js';

export const editarCliente = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const params = clienteIdParamsSchema.safeParse(req.params);
  const body = editarClienteSchema.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: { codigo: 'datos_invalidos', mensaje: 'Los datos enviados no son válidos', detalles: [] } });
    return;
  }
  try {
    const identidad = obtenerIdentidadAcceso(res);
    const contextoControl = extraerContextoControl(req, res);
    res.status(200).json({
      cliente: await editarClienteServicio(identidad.usuarioId, params.data.id, body.data, contextoControl),
    });
  } catch (error) {
    next(error);
  }
};
