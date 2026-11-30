import { z } from 'zod';

// RF-01 CA3/RN 5.5.4: la misma regla se valida en cliente y servidor.
const contrasenaSchema = z
  .string()
  .refine((valor) => [...valor].length >= 10, 'La contraseña debe tener al menos 10 caracteres')
  .refine((valor) => [...valor].length <= 128, 'La contraseña debe tener como máximo 128 caracteres')
  .refine((valor) => /\p{Lu}/u.test(valor), 'La contraseña debe incluir una mayúscula')
  .refine((valor) => /\p{Ll}/u.test(valor), 'La contraseña debe incluir una minúscula')
  .refine((valor) => /\p{N}/u.test(valor), 'La contraseña debe incluir un número')
  .refine((valor) => /[\p{P}\p{S}]/u.test(valor), 'La contraseña debe incluir un símbolo');

const esZonaHorariaValida = (valor: string): boolean => {
  try {
    new Intl.DateTimeFormat('es-EC', { timeZone: valor });
    return true;
  } catch {
    return false;
  }
};

// RF-01 CA1/RN 5.5.5: `rol` se acepta explícitamente y se descarta; nunca eleva privilegios.
export const registroSchema = z
  .object({
    nombre: z.string().trim().min(1).max(120),
    negocio: z.string().trim().min(1).max(160),
    correo: z.string().trim().toLowerCase().email().max(254),
    contrasena: contrasenaSchema,
    confirmarContrasena: z.string(),
    aceptaPolitica: z.literal(true, {
      error: 'Debes aceptar la política de privacidad',
    }),
    aceptaTerminos: z.literal(true, {
      error: 'Debes aceptar los términos de uso',
    }),
    declaraMayoriaEdad: z.literal(true, {
      error: 'Debes declarar que eres mayor de edad',
    }),
    zonaHoraria: z
      .string()
      .trim()
      .min(1)
      .refine(esZonaHorariaValida, 'La zona horaria debe ser un identificador IANA válido')
      .default('America/Guayaquil'),
    dispositivoId: z.string().uuid(),
    tokenExpo: z.string().trim().min(1).max(512).nullable().optional(),
    rol: z.unknown().optional().transform(() => undefined),
  })
  .strict()
  .refine((entrada) => entrada.contrasena === entrada.confirmarContrasena, {
    path: ['confirmarContrasena'],
    error: 'Las contraseñas no coinciden',
  });

export type RegistroEntrada = z.infer<typeof registroSchema>;
