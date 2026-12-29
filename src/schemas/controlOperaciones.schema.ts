import { z } from 'zod';

export const solicitarWebSchema = z
  .object({
    solicitud_id: z.string().uuid(),
    version_esperada: z.number().int().positive().optional(),
  })
  .strict();

export const responderMovilSchema = z
  .object({
    solicitud_id: z.string().uuid(),
    accion: z.enum(['aceptar', 'rechazar']),
    ultima_sync_en: z.string().datetime().optional(),
  })
  .strict();

export const confirmarWebSchema = z
  .object({
    solicitud_id: z.string().uuid(),
    ultima_sync_en: z.string().datetime().optional(),
  })
  .strict();

export const cancelarControlSchema = z
  .object({
    solicitud_id: z.string().uuid(),
  })
  .strict();

export const devolverMovilSchema = z
  .object({
    solicitud_id: z.string().uuid(),
  })
  .strict();

export const confirmarMovilSchema = z
  .object({
    solicitud_id: z.string().uuid().optional(),
    cursor_alcanzado: z.string().max(512).nullable().optional(),
    ultima_sync_en: z.string().datetime().optional(),
  })
  .strict();

export const recuperarWebSchema = z
  .object({
    solicitud_id: z.string().uuid(),
    confirmacion_riesgo: z.literal(true),
    accion: z.enum(['recuperar', 'conciliar']).default('recuperar'),
  })
  .strict();

export const compatibilidadMovilSchema = z
  .object({
    compatible: z.boolean(),
    version_app: z.string().trim().min(1).max(32).optional(),
  })
  .strict();
