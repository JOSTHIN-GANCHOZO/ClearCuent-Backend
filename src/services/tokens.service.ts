import { createHash, randomUUID } from 'node:crypto';

import { compactVerify, errors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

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

interface CrearTokenAccesoEntrada {
  usuarioId: string;
  rol: RolUsuario;
  sesionId: string;
  dispositivoId: string;
  ahora: Date;
}

export interface TokenAccesoEmitido {
  tokenAcceso: string;
  accesoExpiraEn: Date;
}

export interface ClaimsTokenRenovacion {
  usuarioId: string;
  sesionId: string;
  dispositivoId: string;
}

export interface ClaimsTokenAcceso extends ClaimsTokenRenovacion {
  rol: RolUsuario;
}

export type ResultadoVerificacionTokenAcceso =
  | { valido: true; claims: ClaimsTokenAcceso }
  | { valido: false; causa: 'invalido' | 'vencido' };

export type ResultadoVerificacionTokenRenovacion =
  | { valido: true; claims: ClaimsTokenRenovacion }
  | { valido: false; causa: 'invalido' | 'vencido' };

export interface TokensEmitidos {
  tokenAcceso: string;
  tokenRenovacion: string;
  accesoExpiraEn: Date;
  renovacionExpiraEn: Date;
  hashTokenRenovacion: string;
}

const claimsRenovacionSchema = z
  .object({
    sub: z.string().uuid(),
    sid: z.string().uuid(),
    did: z.string().uuid(),
    tipo: z.literal('refresh'),
    jti: z.string().uuid(),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive(),
    iss: z.literal(EMISOR),
    aud: z.literal(AUDIENCIA),
  })
  .strict();

const claimsAccesoSchema = z
  .object({
    sub: z.string().uuid(),
    rol: z.enum(['MERCHANT', 'ADMIN']),
    sid: z.string().uuid(),
    did: z.string().uuid(),
    tipo: z.literal('access'),
    jti: z.string().uuid(),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().positive(),
    iss: z.literal(EMISOR),
    aud: z.literal(AUDIENCIA),
  })
  .strict();

export const crearTokenAcceso = async (
  entrada: CrearTokenAccesoEntrada,
): Promise<TokenAccesoEmitido> => {
  const { secretoAcceso } = obtenerConfiguracionAuth();
  const emitidoEn = Math.floor(entrada.ahora.getTime() / 1000);
  const accesoExpira = emitidoEn + SEGUNDOS_ACCESO;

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

  return { tokenAcceso, accesoExpiraEn: new Date(accesoExpira * 1000) };
};

export const verificarTokenAcceso = async (
  token: string,
): Promise<ResultadoVerificacionTokenAcceso> => {
  try {
    const { secretoAcceso } = obtenerConfiguracionAuth();
    const { payload } = await jwtVerify(token, secretoAcceso, {
      algorithms: ['HS256'],
      issuer: EMISOR,
      audience: AUDIENCIA,
    });
    const claims = claimsAccesoSchema.safeParse(payload);
    if (!claims.success) {
      return { valido: false, causa: 'invalido' };
    }

    return {
      valido: true,
      claims: {
        usuarioId: claims.data.sub,
        rol: claims.data.rol,
        sesionId: claims.data.sid,
        dispositivoId: claims.data.did,
      },
    };
  } catch (error) {
    if (error instanceof errors.JWTExpired) {
      return { valido: false, causa: 'vencido' };
    }
    return { valido: false, causa: 'invalido' };
  }
};

// RF-04 CA1: logout verifica firma y claims, pero admite un access expirado para reintentos.
export const verificarTokenAccesoLogout = async (
  token: string,
): Promise<ResultadoVerificacionTokenAcceso> => {
  try {
    const { secretoAcceso } = obtenerConfiguracionAuth();
    const { payload, protectedHeader } = await compactVerify(token, secretoAcceso, {
      algorithms: ['HS256'],
    });
    if (protectedHeader.typ !== 'JWT') {
      return { valido: false, causa: 'invalido' };
    }

    const datos = JSON.parse(new TextDecoder().decode(payload)) as unknown;
    const claims = claimsAccesoSchema.safeParse(datos);
    if (!claims.success) {
      return { valido: false, causa: 'invalido' };
    }

    return {
      valido: true,
      claims: {
        usuarioId: claims.data.sub,
        rol: claims.data.rol,
        sesionId: claims.data.sid,
        dispositivoId: claims.data.did,
      },
    };
  } catch {
    return { valido: false, causa: 'invalido' };
  }
};

export const verificarTokenRenovacion = async (
  token: string,
): Promise<ResultadoVerificacionTokenRenovacion> => {
  try {
    const { secretoRenovacion } = obtenerConfiguracionAuth();
    const { payload } = await jwtVerify(token, secretoRenovacion, {
      algorithms: ['HS256'],
      issuer: EMISOR,
      audience: AUDIENCIA,
    });
    const claims = claimsRenovacionSchema.safeParse(payload);
    if (!claims.success) {
      return { valido: false, causa: 'invalido' };
    }

    return {
      valido: true,
      claims: {
        usuarioId: claims.data.sub,
        sesionId: claims.data.sid,
        dispositivoId: claims.data.did,
      },
    };
  } catch (error) {
    if (error instanceof errors.JWTExpired) {
      return { valido: false, causa: 'vencido' };
    }
    return { valido: false, causa: 'invalido' };
  }
};

export const crearTokens = async (entrada: CrearTokensEntrada): Promise<TokensEmitidos> => {
  const { secretoRenovacion } = obtenerConfiguracionAuth();
  const emitidoEn = Math.floor(entrada.ahora.getTime() / 1000);
  const renovacionExpira = emitidoEn + SEGUNDOS_RENOVACION;
  const acceso = await crearTokenAcceso(entrada);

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
    tokenAcceso: acceso.tokenAcceso,
    tokenRenovacion,
    accesoExpiraEn: acceso.accesoExpiraEn,
    renovacionExpiraEn: new Date(renovacionExpira * 1000),
    hashTokenRenovacion: createHash('sha256').update(tokenRenovacion).digest('hex'),
  };
};

// RFC 9700 §4.14: la rotación emite un nuevo jti conservando el expiraEn fijo de 30 días.
export const crearTokenRenovacionRotado = async (entrada: {
  usuarioId: string;
  sesionId: string;
  dispositivoId: string;
  ahora: Date;
  expiraEn: Date;
}): Promise<{ tokenRenovacion: string; hashTokenRenovacion: string }> => {
  const { secretoRenovacion } = obtenerConfiguracionAuth();
  const emitidoEn = Math.floor(entrada.ahora.getTime() / 1000);
  const renovacionExpira = Math.floor(entrada.expiraEn.getTime() / 1000);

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
    tokenRenovacion,
    hashTokenRenovacion: createHash('sha256').update(tokenRenovacion).digest('hex'),
  };
};
