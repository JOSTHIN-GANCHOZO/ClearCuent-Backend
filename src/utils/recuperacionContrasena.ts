import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

import { obtenerSecretoRecuperacion } from '../config/entorno.js';

// RF-03 CA4: código numérico de seis dígitos, vigente durante 15 minutos.
export const MAXIMO_INTENTOS_RECUPERACION = 5;
export const VIGENCIA_RECUPERACION_MILISEGUNDOS = 15 * 60 * 1000;
export const VIGENCIA_COMPROBANTE_RECUPERACION_MILISEGUNDOS = 10 * 60 * 1000;

const hmac = (valor: string): string =>
  createHmac('sha256', obtenerSecretoRecuperacion()).update(valor).digest('hex');

export const crearHmacCorreoRecuperacion = (correo: string): string =>
  hmac(correo.trim().toLowerCase());

export const crearHmacComprobanteRecuperacion = (comprobante: string): string =>
  hmac(`comprobante:${comprobante}`);

export const crearHashCodigoRecuperacion = (usuarioId: string, codigo: string): string =>
  hmac(`${usuarioId}:${codigo}`);

export const generarCodigoRecuperacion = (): string =>
  randomInt(0, 1_000_000).toString().padStart(6, '0');

// RF-03 CA2: se entregan 32 bytes aleatorios y se guarda únicamente su SHA-256.
export const generarComprobanteRecuperacion = (): string => randomBytes(32).toString('base64url');

export const crearHashComprobanteRecuperacion = (comprobante: string): string =>
  createHash('sha256').update(comprobante).digest('hex');

export const compararHashRecuperacion = (recibido: string, esperado: string): boolean => {
  const hashRecibido = Buffer.from(recibido, 'hex');
  const hashEsperado = Buffer.from(esperado, 'hex');
  return hashRecibido.length === hashEsperado.length && timingSafeEqual(hashRecibido, hashEsperado);
};
