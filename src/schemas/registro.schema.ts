import { z } from 'zod';

const normalizarTextoRegistro = (valor: string): string =>
  valor.normalize('NFC').trim().replace(/ +/g, ' ');

// RF-01 CA1: se conserva la escritura real del nombre (tildes y ñ), normalizando espacios.
const nombreRegistroSchema = z
  .string()
  .transform(normalizarTextoRegistro)
  .superRefine((valor, contexto) => {
    if (valor.length === 0) {
      contexto.addIssue({ code: 'custom', message: 'Ingresa tu nombre y apellido.' });
      return;
    }
    if ([...valor].length > 120) {
      contexto.addIssue({
        code: 'custom',
        message: 'El nombre no puede superar 120 caracteres.',
      });
      return;
    }
    if (!/^[\p{L} ]+$/u.test(valor)) {
      contexto.addIssue({ code: 'custom', message: 'Usa únicamente letras y espacios.' });
      return;
    }
    if (valor.split(' ').length < 2) {
      contexto.addIssue({
        code: 'custom',
        message: 'Ingresa al menos un nombre y un apellido.',
      });
    }
  });

const negocioRegistroSchema = z
  .string()
  .transform(normalizarTextoRegistro)
  .superRefine((valor, contexto) => {
    if (valor.length === 0) {
      contexto.addIssue({ code: 'custom', message: 'Ingresa el nombre de tu negocio.' });
      return;
    }
    if ([...valor].length < 2) {
      contexto.addIssue({
        code: 'custom',
        message: 'El nombre del negocio debe tener al menos 2 caracteres.',
      });
      return;
    }
    if ([...valor].length > 80) {
      contexto.addIssue({
        code: 'custom',
        message: 'El nombre del negocio no puede superar 80 caracteres.',
      });
      return;
    }
    if (!/^[\p{L}\p{N} &'.,/()-]+$/u.test(valor)) {
      contexto.addIssue({
        code: 'custom',
        message: 'El nombre del negocio contiene caracteres no permitidos.',
      });
      return;
    }
    if (!/\p{L}/u.test(valor)) {
      contexto.addIssue({
        code: 'custom',
        message: 'El nombre del negocio debe incluir al menos una letra.',
      });
    }
  });

// RF-01 CA3/RN 5.5.4: la misma regla se valida en cliente y servidor.
const contrasenaSchema = z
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

const esZonaHorariaValida = (valor: string): boolean => {
  try {
    new Intl.DateTimeFormat('es-EC', { timeZone: valor });
    return true;
  } catch {
    return false;
  }
};

const registroBaseCampos = {
  nombre: nombreRegistroSchema,
  negocio: negocioRegistroSchema,
  correo: z.string().trim().toLowerCase().email().max(254),
  // AM-48/RF-01 CA6: comprobante opaco emitido tras verificar el correo.
  comprobanteVerificacion: z.string().trim().min(32).max(128),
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
  rol: z.unknown().optional().transform(() => undefined),
};

// RF-01 CA1/RN 5.5.5: `rol` se acepta explícitamente y se descarta; nunca eleva privilegios.
export const registroSchema = z
  .object({
    ...registroBaseCampos,
    dispositivoId: z.string().uuid(),
    tokenExpo: z.string().trim().min(1).max(512).nullable().optional(),
  })
  .strict()
  .refine((entrada) => entrada.contrasena === entrada.confirmarContrasena, {
    path: ['confirmarContrasena'],
    error: 'Las contraseñas no coinciden',
  });

export const registroWebSchema = z
  .object(registroBaseCampos)
  .strict()
  .refine((entrada) => entrada.contrasena === entrada.confirmarContrasena, {
    path: ['confirmarContrasena'],
    error: 'Las contraseñas no coinciden',
  });

export type RegistroEntrada = z.infer<typeof registroSchema>;
export type RegistroWebEntrada = z.infer<typeof registroWebSchema>;
