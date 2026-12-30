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
    version_esperada: z.number().int().positive().optional(),
    contrasena: z.string().min(1).max(200).optional(),
    id_token_google: z.string().trim().min(20).max(4096).optional(),
    reautenticacion_token: z.string().trim().min(10).max(2048).optional(),
    motivo: z.string().trim().min(3).max(200).optional(),
  })
  .strict();

export const importarMovimientosConciliacionSchema = z
  .object({
    movimientos: z
      .array(
        z
          .object({
            tipo_registro: z.enum(['abono', 'venta', 'egreso']).default('abono'),
            referencia_origen: z.string().trim().max(120).nullable().optional(),
            cliente_id: z.string().uuid().nullable().optional(),
            venta_id: z.string().uuid().nullable().optional(),
            monto_centavos: z.number().int().positive(),
            fecha_operacion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            metodo_pago: z.enum(['efectivo', 'transferencia']).default('efectivo'),
            observacion: z.string().trim().max(250).nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

export const importarMovimientosMovilSchema = z
  .object({
    contrasena: z.string().min(1).max(200).optional(),
    id_token_google: z.string().trim().min(20).max(4096).optional(),
    movimientos: importarMovimientosConciliacionSchema.shape.movimientos,
  })
  .strict()
  .refine((d) => Boolean(d.contrasena) !== Boolean(d.id_token_google));

export const resolverMovimientoConciliacionSchema = z
  .object({
    accion: z.enum([
      'vincular_existente',
      'registrar_nuevo',
      'mantener_separado',
      'descartar',
    ]),
    entidad_vinculada_id: z.string().uuid().optional(),
    venta_id: z.string().uuid().optional(),
    metodo_pago: z.enum(['efectivo', 'transferencia']).optional(),
    observacion: z.string().trim().max(250).optional(),
  })
  .strict();

export const cerrarConciliacionSchema = z
  .object({
    tipo_cierre: z.enum(['telefono_recuperado', 'telefono_irrecuperable']),
    fundamento: z.string().trim().min(5).max(300),
    version_esperada: z.number().int().positive().optional(),
  })
  .strict();

export const reabrirConciliacionSchema = z
  .object({
    motivo: z.string().trim().min(5).max(300),
  })
  .strict();

export const compatibilidadMovilSchema = z
  .object({
    compatible: z.boolean(),
    version_app: z.string().trim().min(1).max(32).optional(),
  })
  .strict();
