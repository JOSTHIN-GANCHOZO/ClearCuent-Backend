import { z } from 'zod';

// RF-01 CA3 / RF-03 CA2 / RN 5.5.4: política unificada de contraseña (10-64 caracteres, mayúscula, minúscula, número y símbolo).
export const contrasenaFuerteSchema = z
  .string()
  .refine((valor) => [...valor].length >= 10, 'La contraseña debe tener al menos 10 caracteres')
  .refine((valor) => [...valor].length <= 64, 'La contraseña debe tener como máximo 64 caracteres')
  .refine(
    (valor) => !/\p{Cc}/u.test(valor),
    'La contraseña no puede incluir saltos de línea ni caracteres de control',
  )
  .refine((valor) => /\p{Lu}/u.test(valor), 'La contraseña debe incluir una mayúscula')
  .refine((valor) => /\p{Ll}/u.test(valor), 'La contraseña debe incluir una minúscula')
  .refine((valor) => /\p{N}/u.test(valor), 'La contraseña debe incluir un número')
  .refine((valor) => /[\p{P}\p{S}]/u.test(valor), 'La contraseña debe incluir un símbolo');
