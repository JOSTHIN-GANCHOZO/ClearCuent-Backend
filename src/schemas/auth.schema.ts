import { z } from 'zod';

// RF-02: el login móvil recibe solo credenciales y datos del dispositivo.
export const loginSchema = z
  .object({
    correo: z.string().trim().toLowerCase().email().max(254),
    contrasena: z.string().min(10).max(128),
    dispositivoId: z.string().uuid(),
    tokenExpo: z.string().trim().min(1).max(512).nullable().optional(),
    confirmar_cambio_dispositivo: z.boolean().optional().default(false),
  })
  .strict();

export type LoginEntrada = z.infer<typeof loginSchema>;

// RF-02 CA4: la renovación recibe el JWT únicamente mediante Authorization: Bearer.
export const tokenRenovacionHeaderSchema = z
  .string()
  .regex(/^Bearer [^\s]+$/)
  .transform((autorizacion) => autorizacion.slice('Bearer '.length));

// RF-02 CA4/RN 5.5.4: renovar no admite campos en el cuerpo.
export const renovacionBodySchema = z.object({}).strict().optional();
