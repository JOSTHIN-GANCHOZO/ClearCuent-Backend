import { z } from 'zod';
// RF-06 / RI-15: conservar ceros iniciales y validar formato de banco/titular/cuenta.
const texto = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !v.includes('\0'));

const sinNumeros = (max: number, mensaje: string) =>
  texto(max).refine((v) => !/\d/.test(v), mensaje);

export const crearSchema = z
  .object({
    banco: sinNumeros(120, 'El nombre del banco no debe contener números'),
    tipo_cuenta: sinNumeros(50, 'El tipo de cuenta no debe contener números'),
    numero_cuenta: texto(80).regex(/^[0-9-]+$/, 'El número de cuenta solo admite dígitos y guiones'),
    titular: sinNumeros(160, 'El nombre del titular no debe contener números'),
  })
  .strict();
export const editarSchema = crearSchema.partial().refine((v) => Object.keys(v).length > 0);
export const idSchema = z.string().uuid();
export type Datos = z.infer<typeof crearSchema>;
export type Cambios = z.infer<typeof editarSchema>;
