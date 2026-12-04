import { z } from 'zod';

// AM-48/RF-01 CA6: la solicitud solo recibe el correo; el código no viaja en esta llamada.
export const solicitudVerificacionSchema = z
  .object({
    correo: z.string().trim().toLowerCase().email().max(254),
  })
  .strict();

export type SolicitudVerificacionEntrada = z.infer<typeof solicitudVerificacionSchema>;

export const confirmacionVerificacionSchema = z
  .object({
    correo: z.string().trim().toLowerCase().email().max(254),
    codigo: z.string().regex(/^\d{6}$/, 'El código debe tener 6 dígitos'),
  })
  .strict();

export type ConfirmacionVerificacionEntrada = z.infer<typeof confirmacionVerificacionSchema>;
