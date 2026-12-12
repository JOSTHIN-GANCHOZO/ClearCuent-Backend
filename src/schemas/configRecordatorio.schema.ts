import { z } from 'zod';

// RF-40 CA3: hora de envío permitida entre 08:00 y 20:00 (inclusive).
const horaEnvioSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/)
  .refine((valor) => {
    const [h, m] = valor.split(':').map(Number);
    const minutos = (h ?? 0) * 60 + (m ?? 0);
    return minutos >= 8 * 60 && minutos <= 20 * 60;
  }, 'La hora de envío debe estar entre 08:00 y 20:00');

export const actualizarConfigRecordatoriosSchema = z
  .object({
    dias_antes: z.number().int().min(1).max(7),
    aviso_dia_vencimiento: z.boolean(),
    frecuencia_mora: z.number().int().min(1).max(7),
    max_recordatorios: z.number().int().min(1).max(10),
    hora_envio: horaEnvioSchema,
    plantilla_mensaje: z.string().trim().min(1).max(2000),
  })
  .strict();

export const registrarTokenPushSchema = z
  .object({
    token_expo: z.string().trim().min(1).max(300).nullable(),
  })
  .strict();

export type ActualizarConfigRecordatoriosEntrada = z.infer<
  typeof actualizarConfigRecordatoriosSchema
>;
