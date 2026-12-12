import { z } from 'zod';

// RF-42 / RF-43 / AM-46: registro online de recordatorio por WhatsApp como «iniciado».
export const crearRecordatorioSchema = z
  .object({
    cuota_id: z.string().uuid(),
  })
  .strict();

export const cuotaIdParamsSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();
