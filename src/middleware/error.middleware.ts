import type { NextFunction, Request, Response } from 'express';

import { esProduccion } from '../config/entorno.js';
import { ErrorAuth } from '../services/auth.service.js';
import { ErrorCliente } from '../services/clientes.service.js';
import { ErrorControlOperaciones } from '../services/controlOperaciones.service.js';
import { ErrorEgreso } from '../services/egresos.service.js';
import { ErrorR2 } from '../services/almacenamientoR2.service.js';
import { ErrorProducto } from '../services/productos.service.js';
import { ErrorRecordatorio } from '../services/recordatorios.service.js';
import { ErrorSolicitudMejora } from '../services/solicitudesMejora.service.js';
import { ErrorWebAuth } from '../services/webAuth.service.js';

const respuestasAuth = {
  credenciales_invalidas: {
    estado: 401,
    mensaje: 'Correo o contraseña incorrectos',
  },
  acceso_bloqueado: {
    estado: 429,
    mensaje: 'Acceso bloqueado temporalmente. Intenta nuevamente más tarde',
  },
  otra_sesion_activa: {
    estado: 409,
    mensaje: 'Existe una sesión activa en otro dispositivo',
  },
  acceso_denegado: {
    estado: 403,
    mensaje: 'No tienes permiso para realizar esta acción',
  },
  dispositivo_en_uso: {
    estado: 409,
    mensaje: 'El dispositivo ya está asociado a otra cuenta',
  },
  datos_invalidos: {
    estado: 400,
    mensaje: 'Los datos enviados no son válidos',
  },
  correo_ya_registrado: {
    estado: 409,
    mensaje: 'El correo ya está registrado',
  },
  codigo_invalido_o_vencido: {
    estado: 400,
    mensaje: 'El código no es válido o ha vencido',
  },
  comprobante_invalido_o_vencido: {
    estado: 400,
    mensaje: 'El comprobante no es válido o ha vencido',
  },
  servicio_no_disponible: {
    estado: 503,
    mensaje: 'El servicio de correo no está disponible',
  },
  token_expo_en_uso: {
    estado: 409,
    mensaje: 'El token del dispositivo ya está en uso',
  },
  token_invalido: {
    estado: 401,
    mensaje: 'El token no es válido',
  },
  token_vencido: {
    estado: 401,
    mensaje: 'El token ha vencido',
  },
  sesion_revocada: {
    estado: 401,
    mensaje: 'La sesión ya no está vigente',
  },
} as const;

export const manejarErrores = (
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void => {
  void next;

  if (error instanceof SyntaxError && Object.hasOwn(error, 'body')) {
    res.status(400).json({
      error: {
        codigo: 'datos_invalidos',
        mensaje: 'El cuerpo JSON no es válido',
        detalles: [],
      },
    });
    return;
  }

  if (error instanceof ErrorAuth) {
    const respuesta = respuestasAuth[error.codigo];
    if (error.reintentarEnSegundos) {
      res.setHeader('Retry-After', String(error.reintentarEnSegundos));
    }
    res.status(respuesta.estado).json({
      error: {
        codigo: error.codigo,
        mensaje: respuesta.mensaje,
        detalles: [],
      },
    });
    return;
  }

  if (error instanceof ErrorCliente) {
    res.status(404).json({ error: { codigo: error.codigo, mensaje: 'El cliente no está disponible', detalles: [] } });
    return;
  }

  if (error instanceof ErrorEgreso) {
    if (error.codigo === 'egreso_anulado') {
      res.status(409).json({
        error: { codigo: error.codigo, mensaje: 'No se puede editar un egreso anulado', detalles: [] },
      });
      return;
    }
    res.status(404).json({
      error: { codigo: error.codigo, mensaje: 'El egreso no está disponible', detalles: [] },
    });
    return;
  }

  if (error instanceof ErrorRecordatorio) {
    res.status(404).json({
      error: { codigo: error.codigo, mensaje: 'La cuota no está disponible', detalles: [] },
    });
    return;
  }

  if (error instanceof ErrorProducto) {
    if (error.codigo === 'codigo_duplicado') {
      res.status(409).json({
        error: {
          codigo: error.codigo,
          mensaje: 'Ya existe otro producto con ese código en tu catálogo',
          detalles: [],
        },
      });
      return;
    }
    if (error.codigo === 'producto_con_ventas') {
      res.status(409).json({
        error: {
          codigo: error.codigo,
          mensaje: 'El producto tiene ventas registradas y solo puede desactivarse',
          detalles: [],
        },
      });
      return;
    }
    res.status(404).json({
      error: { codigo: error.codigo, mensaje: 'El producto no está disponible', detalles: [] },
    });
    return;
  }

  if (error instanceof ErrorR2) {
    const estado = error.codigo === 'r2_no_configurado' ? 503 : 502;
    res.status(estado).json({
      error: {
        codigo: error.codigo,
        mensaje: 'El servicio de imágenes no está disponible en este momento',
        detalles: [],
      },
    });
    return;
  }

  if (error instanceof ErrorWebAuth) {
    const mapaWebAuth: Record<ErrorWebAuth['codigo'], { estado: number; mensaje: string }> = {
      datos_invalidos: { estado: 400, mensaje: 'Los datos enviados no son válidos' },
      credenciales_invalidas: { estado: 401, mensaje: 'Correo o contraseña incorrectos' },
      acceso_bloqueado: {
        estado: 429,
        mensaje: 'Acceso bloqueado temporalmente por intentos fallidos. Intenta más tarde',
      },
      no_autenticado: { estado: 401, mensaje: 'Debes iniciar sesión para continuar' },
      acceso_denegado: { estado: 403, mensaje: 'No tienes permiso para realizar esta acción' },
    };
    if (error.reintentarEnSegundos) {
      res.setHeader('Retry-After', String(error.reintentarEnSegundos));
    }
    const respuesta = mapaWebAuth[error.codigo];
    res.status(respuesta.estado).json({
      error: {
        codigo: error.codigo,
        mensaje: respuesta.mensaje,
        detalles: [],
      },
    });
    return;
  }

  if (error instanceof ErrorControlOperaciones) {
    res.status(error.estadoHttp).json({
      error: {
        codigo: error.codigo,
        mensaje: error.mensaje,
        detalles: [],
        ...(error.estadoControl ? { control: error.estadoControl } : {}),
      },
    });
    return;
  }

  if (error instanceof ErrorSolicitudMejora) {
    const mapaSolicitudes = {
      datos_invalidos: { estado: 400, mensaje: 'Los datos de la solicitud no son válidos' },
      limite_solicitudes_diario: {
        estado: 429,
        mensaje: 'Has alcanzado el límite diario de solicitudes (3 cada 24 h)',
      },
      solicitud_no_encontrada: { estado: 404, mensaje: 'Solicitud no encontrada' },
    };
    const respuesta = mapaSolicitudes[error.codigo];
    res.status(respuesta.estado).json({
      error: { codigo: error.codigo, mensaje: respuesta.mensaje, detalles: [] },
    });
    return;
  }

  if (error instanceof Error && error.message === 'cursor_invalido') {
    res.status(400).json({ error: { codigo: 'cursor_invalido', mensaje: 'El cursor no es válido', detalles: [] } });
    return;
  }

  if (error instanceof Error && error.message === 'sesion_revocada') {
    res.status(401).json({ error: { codigo: 'sesion_revocada', mensaje: 'La sesión ya no está vigente', detalles: [] } });
    return;
  }

  // RNF-04: el detalle técnico no se expone ni incluye datos de la solicitud.
  if (!esProduccion() && process.env.NODE_ENV !== 'test') {
    const tipoError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error(`Error interno no controlado [${_req.method} ${_req.path}] -> ${tipoError}`);
  } else {
    console.error('Error interno no controlado');
  }
  res.status(500).json({
    error: {
      codigo: 'error_interno',
      mensaje: 'No fue posible procesar la solicitud',
      detalles: [],
    },
  });
};
