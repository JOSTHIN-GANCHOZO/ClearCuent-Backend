import { createHash, randomUUID } from 'node:crypto';

import { SignJWT } from 'jose';

import { obtenerConfiguracionAuth } from '../config/entorno.js';
import type { RolUsuario } from '../models/usuario.model.js';

const EMISOR = 'clearcuent-api';
const AUDIENCIA = 'clearcuent-mobile';
const SEGUNDOS_ACCESO = 15 * 60;
const SEGUNDOS_RENOVACION = 30 * 24 * 60 * 60;

interface CrearTokensEntrada {
  usuarioId: string;
  rol: RolUsuario;
  sesionId: string;
  dispositivoId: string;
  ahora: Date;
}

export interface TokensEmitidos {
  tokenAcceso: string;
  tokenRenovacion: string;
  accesoExpiraEn: Date;
  renovacionExpiraEn: Date;
  hashTokenRenovacion: string;
}

export const crearTokens = async (entrada: CrearTokensEntrada): Promise<TokensEmitidos> => {
  const { secretoAcceso, secretoRenovacion } = obtenerConfiguracionAuth();
  const emitidoEn = Math.floor(entrada.ahora.getTime() / 1000);
  const accesoExpira = emitidoEn + SEGUNDOS_ACCESO;
  const renovacionExpira = emitidoEn + SEGUNDOS_RENOVACION;

  const tokenAcceso = await new SignJWT({
    rol: entrada.rol,
    sid: entrada.sesionId,
    did: entrada.dispositivoId,
    tipo: 'access',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(entrada.usuarioId)
    .setIssuer(EMISOR)
    .setAudience(AUDIENCIA)
    .setJti(randomUUID())
    .setIssuedAt(emitidoEn)
    .setExpirationTime(accesoExpira)
    .sign(secretoAcceso);

  const tokenRenovacion = await new SignJWT({
    sid: entrada.sesionId,
    did: entrada.dispositivoId,
    tipo: 'refresh',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(entrada.usuarioId)
    .setIssuer(EMISOR)
    .setAudience(AUDIENCIA)
    .setJti(randomUUID())
    .setIssuedAt(emitidoEn)
    .setExpirationTime(renovacionExpira)
    .sign(secretoRenovacion);

  return {
    tokenAcceso,
    tokenRenovacion,
    accesoExpiraEn: new Date(accesoExpira * 1000),
    renovacionExpiraEn: new Date(renovacionExpira * 1000),
    hashTokenRenovacion: createHash('sha256').update(tokenRenovacion).digest('hex'),
  };
};
