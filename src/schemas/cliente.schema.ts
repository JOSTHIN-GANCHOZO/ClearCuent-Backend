import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { z } from 'zod';

const textoObligatorio = (maximo: number) => z.string().trim().min(1).max(maximo);
const textoOpcional = (maximo: number) => z.string().trim().min(1).max(maximo).nullable();

export const telefonoSchema = z
  .string()
  .trim()
  .max(32)
  .refine((valor) => {
    const telefono = parsePhoneNumberFromString(valor);
    return telefono?.isValid() === true && telefono.number === valor;
  }, 'El teléfono debe ser válido y estar normalizado en formato internacional');

const limiteCreditoOpcional = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .nullable()
  .optional();

export const datosClienteSchema = z
  .object({
    nombre: textoObligatorio(120),
    telefono: telefonoSchema,
    direccion: textoOpcional(300).optional(),
    notas: textoOpcional(1000).optional(),
    limite_credito: limiteCreditoOpcional,
  })
  .strict();

export const editarClienteSchema = z
  .object({
    nombre: textoObligatorio(120).optional(),
    telefono: telefonoSchema.optional(),
    direccion: textoOpcional(300).optional(),
    notas: textoOpcional(1000).optional(),
    // RF-14 CA1-CA3: configuración por cliente; requiere conexión (RN 5.6.7).
    recordatorios_activos: z.boolean().optional(),
    limite_credito: limiteCreditoOpcional,
  })
  .strict()
  .refine((datos) => Object.keys(datos).length > 0, 'Debe enviarse al menos un campo');

export const clienteIdParamsSchema = z.object({ id: z.string().uuid() }).strict();

export type EditarClienteEntrada = z.infer<typeof editarClienteSchema>;
