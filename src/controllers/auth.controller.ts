import type { NextFunction, Request, Response } from 'express';
import type { ZodError } from 'zod';

import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import {
  editarPerfilSchema,
  eliminarCuentaSchema,
  googleLoginSchema,
  loginSchema,
  reautenticacionPerfilSchema,
  renovacionBodySchema,
  tokenRenovacionHeaderSchema,
} from '../schemas/auth.schema.js';
import { registroSchema } from '../schemas/registro.schema.js';
import {
  confirmacionRecuperacionSchema,
  restablecimientoContrasenaSchema,
  solicitudRecuperacionSchema,
} from '../schemas/recuperacionContrasena.schema.js';
import {
  confirmacionVerificacionSchema,
  solicitudVerificacionSchema,
} from '../schemas/verificacionCorreo.schema.js';
import {
  autenticar,
  autenticarConGoogle,
  cerrarSesion as cerrarSesionServicio,
  editarPerfil as editarPerfilServicio,
  eliminarCuenta as eliminarCuentaServicio,
  ErrorAuth,
  reautenticarPerfil as reautenticarPerfilServicio,
  registrar,
  renovarSesion,
} from '../services/auth.service.js';
import {
  confirmarVerificacionCorreo,
  solicitarVerificacionCorreo,
} from '../services/verificacionCorreo.service.js';
import {
  confirmarRecuperacionContrasena,
  restablecerContrasena as restablecerContrasenaServicio,
  solicitarRecuperacionContrasena,
} from '../services/recuperacionContrasena.service.js';

const detallesValidacion = (error?: ZodError) =>
  error?.issues.map((issue) => ({
    campo: issue.path.join('.'),
    codigo: issue.code,
    mensaje: issue.message,
  })) ?? [];

// RF-01 CA1/RN 5.5.4: el controlador valida y delega la transacción al servicio.
export const registro = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const validacion = registroSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    const datos = await registrar(validacion.data);
    res.status(201).json({ datos });
  } catch (error) {
    next(error);
  }
};

// AM-48/RF-01 CA6: la solicitud no crea usuario ni recibe contraseña.
export const solicitarVerificacion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = solicitudVerificacionSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    await solicitarVerificacionCorreo(validacion.data);
    res.status(202).json({ datos: { mensaje: 'Código enviado' } });
  } catch (error) {
    next(error);
  }
};

export const confirmarVerificacion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = confirmacionVerificacionSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    const datos = await confirmarVerificacionCorreo(validacion.data);
    res.status(200).json({ datos });
  } catch (error) {
    next(error);
  }
};

// RF-03 CA1/RNF-04: la respuesta válida es idéntica para inexistente, ADMIN y fallo SMTP.
export const solicitarRecuperacion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = solicitudRecuperacionSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    await solicitarRecuperacionContrasena(validacion.data);
    res.status(202).json({
      datos: { mensaje: 'Si el correo está registrado, recibirás un código.' },
    });
  } catch (error) {
    next(error);
  }
};

// RF-03 CA2-CA4/RNF-04: valida el código y entrega un comprobante opaco de un solo uso.
export const confirmarRecuperacion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = confirmacionRecuperacionSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    const datos = await confirmarRecuperacionContrasena(validacion.data);
    res.status(200).json({ datos });
  } catch (error) {
    next(error);
  }
};

// RF-03 CA2-CA4: no inicia sesión ni devuelve tokens después del cambio.
export const restablecerContrasena = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = restablecimientoContrasenaSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    await restablecerContrasenaServicio(validacion.data);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const validacion = loginSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    const datos = await autenticar(validacion.data);
    res.status(200).json({ datos });
  } catch (error) {
    next(error);
  }
};

export const loginGoogle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const validacion = googleLoginSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    const datos = await autenticarConGoogle(validacion.data);
    res.status(200).json({ datos });
  } catch (error) {
    next(error);
  }
};

export const reautenticarPerfil = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = reautenticacionPerfilSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }

  try {
    const datos = await reautenticarPerfilServicio(obtenerIdentidadAcceso(res), validacion.data);
    res.status(200).json({ datos });
  } catch (error) {
    next(error);
  }
};

export const cerrarSesion = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const cuerpo = renovacionBodySchema.safeParse(req.body);
  if (!cuerpo.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(cuerpo.error),
      },
    });
    return;
  }

  try {
    await cerrarSesionServicio(obtenerIdentidadAcceso(res));
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const renovar = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const cuerpo = renovacionBodySchema.safeParse(req.body);
  if (!cuerpo.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: [
          {
            campo: 'cuerpo',
            codigo: cuerpo.error.issues[0]?.code ?? 'invalid_type',
            mensaje: 'El cuerpo no admite campos',
          },
        ],
      },
    });
    return;
  }

  const validacion = tokenRenovacionHeaderSchema.safeParse(req.header('authorization'));
  if (!validacion.success) {
    next(new ErrorAuth('token_invalido'));
    return;
  }

  try {
    const datos = await renovarSesion(validacion.data);
    res.status(200).json({ datos });
  } catch (error) {
    next(error);
  }
};

export const editarPerfil = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = editarPerfilSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Los datos enviados no son válidos',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }
  try {
    const usuario = await editarPerfilServicio(obtenerIdentidadAcceso(res), validacion.data);
    res.status(200).json({ datos: { usuario } });
  } catch (error) {
    next(error);
  }
};

export const eliminarCuenta = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const validacion = eliminarCuentaSchema.safeParse(req.body);
  if (!validacion.success) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'Ingresa tu contraseña para confirmar',
        detalles: detallesValidacion(validacion.error),
      },
    });
    return;
  }
  try {
    await eliminarCuentaServicio(obtenerIdentidadAcceso(res), validacion.data.contrasena);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};
