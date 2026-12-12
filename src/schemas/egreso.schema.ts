import { z } from 'zod';

import { esFechaNegocioValida } from '../utils/cronogramaCuotas.js';

const fechaNegocioSchema = z.string().refine(esFechaNegocioValida);
const enteroPositivo = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const egresoIdParamsSchema = z.object({ id: z.string().uuid() }).strict();

// RF-30 CA1: edición online de concepto, importe, fecha y tipo.
export const editarEgresoSchema = z
  .object({
    tipo: z.enum(['gasto', 'inversion']).optional(),
    concepto: z.string().trim().min(1).max(160).optional(),
    monto: enteroPositivo.optional(),
    fecha: fechaNegocioSchema.optional(),
  })
  .strict()
  .refine((datos) => Object.keys(datos).length > 0, 'Debe enviarse al menos un campo');

export type EditarEgresoEntrada = z.infer<typeof editarEgresoSchema>;
