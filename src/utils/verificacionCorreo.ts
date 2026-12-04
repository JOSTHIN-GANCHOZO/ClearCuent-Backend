import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

import { obtenerSecretoVerificacionCorreo } from '../config/entorno.js';

// AM-48/RF-01 CA6: límites aprobados del código y del comprobante.
export const LONGITUD_CODIGO = 6;
export const MAXIMO_INTENTOS_CODIGO = 5;
export const VIGENCIA_CODIGO_MILISEGUNDOS = 15 * 60 * 1000;
export const VIGENCIA_COMPROBANTE_MILISEGUNDOS = 15 * 60 * 1000;

export const normalizarCorreo = (correo: string): string => correo.trim().toLowerCase();

// El correo nunca se persiste legible; este HMAC es su identificador estable.
export const crearHmacCorreo = (correo: string): string => {
  const secreto = obtenerSecretoVerificacionCorreo();
  return createHmac('sha256', secreto).update(normalizarCorreo(correo)).digest('hex');
};

// El código se liga al correo mediante su HMAC para que el mismo valor no colisione entre cuentas.
export const crearHashCodigo = (correoHmac: string, codigo: string): string => {
  const secreto = obtenerSecretoVerificacionCorreo();
  return createHmac('sha256', secreto).update(`${correoHmac}:${codigo}`).digest('hex');
};

// AM-48: el comprobante opaco se guarda únicamente como SHA-256.
export const crearHashComprobante = (comprobante: string): string =>
  createHash('sha256').update(comprobante).digest('hex');

export const generarCodigoVerificacion = (): string =>
  randomInt(0, 1_000_000).toString().padStart(LONGITUD_CODIGO, '0');

export const generarComprobanteVerificacion = (): string =>
  randomBytes(32).toString('base64url');

export const compararHash = (recibido: string, esperado: string): boolean => {
  const hashRecibido = Buffer.from(recibido, 'hex');
  const hashEsperado = Buffer.from(esperado, 'hex');
  return (
    hashRecibido.length === hashEsperado.length && timingSafeEqual(hashRecibido, hashEsperado)
  );
};
