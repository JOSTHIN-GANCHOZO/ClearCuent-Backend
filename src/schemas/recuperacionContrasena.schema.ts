import { z } from 'zod';

import { contrasenaFuerteSchema } from './contrasena.schema.js';

const correoSchema = z.string().trim().toLowerCase().email().max(254);

// RF-03 CA1/RNF-04: la solicitud solo acepta el correo normalizado.
export const solicitudRecuperacionSchema = z
  .object({
    correo: correoSchema,
  })
  .strict();

const nuevaContrasenaSchema = contrasenaFuerteSchema;

// RF-03 CA2: confirmar separa la validación del código del cambio de contraseña.
export const confirmacionRecuperacionSchema = z
  .object({
    correo: correoSchema,
    codigo: z.string().regex(/^\d{6}$/, 'El código debe tener 6 dígitos'),
  })
  .strict();

// RF-03 CA2: la contraseña nueva aplica exactamente la regla vigente de RF-01.
export const restablecimientoContrasenaSchema = z
  .object({
    comprobanteRecuperacion: z.string(),
    nuevaContrasena: nuevaContrasenaSchema,
    confirmarContrasena: z.string(),
  })
  .strict()
  .refine((entrada) => entrada.nuevaContrasena === entrada.confirmarContrasena, {
    path: ['confirmarContrasena'],
    error: 'Las contraseñas no coinciden',
  });

export type SolicitudRecuperacionEntrada = z.infer<typeof solicitudRecuperacionSchema>;
export type ConfirmacionRecuperacionEntrada = z.infer<typeof confirmacionRecuperacionSchema>;
export type RestablecimientoContrasenaEntrada = z.infer<typeof restablecimientoContrasenaSchema>;
