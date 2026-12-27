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

// Enmienda A3/RF-04: la identidad se obtiene del access vigente, nunca del cuerpo.
export const reautenticacionPerfilSchema = z
  .object({
    contrasena: z.string().min(10).max(128),
  })
  .strict();

export type ReautenticacionPerfilEntrada = z.infer<typeof reautenticacionPerfilSchema>;

// RF-02 CA4: la renovación recibe el JWT únicamente mediante Authorization: Bearer.
export const tokenRenovacionHeaderSchema = z
  .string()
  .regex(/^Bearer [^\s]+$/)
  .transform((autorizacion) => autorizacion.slice('Bearer '.length));

// RF-02 CA4/RN 5.5.4: renovar no admite campos en el cuerpo.
export const renovacionBodySchema = z.object({}).strict().optional();

const esZonaHorariaValida = (zona: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zona });
    return true;
  } catch {
    return false;
  }
};

export const editarPerfilSchema = z
  .object({
    nombre: z.string().trim().min(1).max(120).optional(),
    negocio: z.string().trim().min(1).max(160).optional(),
    zona_horaria: z.string().trim().min(1).max(64).refine(esZonaHorariaValida).optional(),
  })
  .strict()
  .refine((datos) => Object.keys(datos).length > 0, 'Debe enviarse al menos un campo');

export type EditarPerfilEntrada = z.infer<typeof editarPerfilSchema>;

// RF-55 CA1: eliminar cuenta requiere confirmar con contraseña.
export const eliminarCuentaSchema = z
  .object({
    contrasena: z.string().min(10).max(128),
  })
  .strict();

export const googleLoginSchema = z
  .object({
    idToken: z.string().trim().min(20).max(4096),
    dispositivoId: z.string().uuid(),
    tokenExpo: z.string().trim().min(1).max(512).nullable().optional(),
    confirmar_cambio_dispositivo: z.boolean().optional().default(false),
    negocio: z.string().trim().min(2).max(160).optional(),
    zonaHoraria: z.string().trim().min(1).max(64).refine(esZonaHorariaValida).optional(),
  })
  .strict();

export type GoogleLoginEntrada = z.infer<typeof googleLoginSchema>;
