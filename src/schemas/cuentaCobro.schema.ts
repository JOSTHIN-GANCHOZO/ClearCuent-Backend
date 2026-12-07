import { z } from 'zod';
// RF-06 / RI-15: conservar ceros iniciales y admitir tipos bancarios libres.
const texto = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !v.includes('\0'));
export const crearSchema = z
  .object({
    banco: texto(120),
    tipo_cuenta: texto(50),
    numero_cuenta: texto(80),
    titular: texto(160),
  })
  .strict();
export const editarSchema = crearSchema.partial().refine((v) => Object.keys(v).length > 0);
export const idSchema = z.string().uuid();
export type Datos = z.infer<typeof crearSchema>;
export type Cambios = z.infer<typeof editarSchema>;
