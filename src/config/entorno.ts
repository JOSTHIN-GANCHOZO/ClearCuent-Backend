import { z } from 'zod';

const esquemaBaseDatos = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().trim().min(1).optional(),
  DATABASE_TEST_URL: z.string().trim().min(1).optional(),
});

const esquemaAuth = z.object({
  JWT_ACCESS_SECRET: z.string().min(1),
  JWT_REFRESH_SECRET: z.string().min(1),
});

// AM-48: el HMAC de verificación es independiente de los secretos JWT.
const esquemaVerificacionCorreo = z.object({
  VERIFICACION_CORREO_SECRET: z.string().min(1),
});

// RF-03/RNF-04: recuperación usa un secreto exclusivo, separado de registro y JWT.
const esquemaRecuperacion = z.object({
  RECOVERY_CODE_SECRET: z.string().min(1),
});

const esquemaSync = z.object({ SYNC_CURSOR_SECRET: z.string().min(1) });

const esquemaCorreo = z.object({
  SMTP_HOST: z.string().trim().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_USER: z.string().trim().min(1),
  SMTP_PASSWORD: z.string().min(1),
  EMAIL_FROM: z.string().trim().min(1),
});

const validarSecreto = (nombre: string, secreto: string): Uint8Array => {
  const bytes = new TextEncoder().encode(secreto);
  if (bytes.byteLength < 32) {
    throw new Error(`${nombre} debe tener al menos 32 bytes`);
  }
  return bytes;
};

export interface ConfiguracionAuth {
  secretoAcceso: Uint8Array;
  secretoRenovacion: Uint8Array;
}

export const obtenerConfiguracionAuth = (): ConfiguracionAuth => {
  const entorno = esquemaAuth.parse(process.env);
  const secretoAcceso = validarSecreto('JWT_ACCESS_SECRET', entorno.JWT_ACCESS_SECRET);
  const secretoRenovacion = validarSecreto('JWT_REFRESH_SECRET', entorno.JWT_REFRESH_SECRET);

  if (entorno.JWT_ACCESS_SECRET === entorno.JWT_REFRESH_SECRET) {
    throw new Error('Los secretos JWT deben ser diferentes');
  }

  return { secretoAcceso, secretoRenovacion };
};

export const obtenerSecretoVerificacionCorreo = (): Uint8Array => {
  const entorno = esquemaVerificacionCorreo.parse(process.env);
  if (
    entorno.VERIFICACION_CORREO_SECRET === process.env.JWT_ACCESS_SECRET ||
    entorno.VERIFICACION_CORREO_SECRET === process.env.JWT_REFRESH_SECRET
  ) {
    throw new Error('VERIFICACION_CORREO_SECRET debe ser diferente de los secretos JWT');
  }
  return validarSecreto('VERIFICACION_CORREO_SECRET', entorno.VERIFICACION_CORREO_SECRET);
};

export const obtenerSecretoRecuperacion = (): Uint8Array => {
  const entorno = esquemaRecuperacion.parse(process.env);
  if (
    entorno.RECOVERY_CODE_SECRET === process.env.JWT_ACCESS_SECRET ||
    entorno.RECOVERY_CODE_SECRET === process.env.JWT_REFRESH_SECRET ||
    entorno.RECOVERY_CODE_SECRET === process.env.VERIFICACION_CORREO_SECRET
  ) {
    throw new Error('RECOVERY_CODE_SECRET debe ser diferente de los demás secretos');
  }
  return validarSecreto('RECOVERY_CODE_SECRET', entorno.RECOVERY_CODE_SECRET);
};

export const obtenerSecretoCursorSync = (): Uint8Array => {
  const entorno = esquemaSync.parse(process.env);
  return validarSecreto('SYNC_CURSOR_SECRET', entorno.SYNC_CURSOR_SECRET);
};

export interface ConfiguracionCorreo {
  host: string;
  puerto: number;
  usuario: string;
  contrasena: string;
  remitente: string;
}

export const obtenerConfiguracionCorreo = (): ConfiguracionCorreo => {
  const entorno = esquemaCorreo.parse(process.env);
  return {
    host: entorno.SMTP_HOST,
    puerto: entorno.SMTP_PORT,
    usuario: entorno.SMTP_USER,
    contrasena: entorno.SMTP_PASSWORD,
    remitente: entorno.EMAIL_FROM,
  };
};

export const obtenerUrlBaseDatos = (): string => {
  const entorno = esquemaBaseDatos.parse(process.env);
  const url = entorno.NODE_ENV === 'test' ? entorno.DATABASE_TEST_URL : entorno.DATABASE_URL;

  if (!url) {
    const nombre = entorno.NODE_ENV === 'test' ? 'DATABASE_TEST_URL' : 'DATABASE_URL';
    throw new Error(`Falta la variable ${nombre}`);
  }

  return url;
};

export const esProduccion = (): boolean => process.env.NODE_ENV === 'production';
