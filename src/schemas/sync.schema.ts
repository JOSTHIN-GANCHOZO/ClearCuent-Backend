import { z } from 'zod';

import { datosClienteSchema } from './cliente.schema.js';

const operacionClienteSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('cliente.crear'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: datosClienteSchema,
  })
  .strict();

export const pushSyncSchema = z
  .object({
    version_contrato: z.literal(1),
    dispositivo_id: z.string().uuid(),
    operaciones: z.array(operacionClienteSchema).min(1).max(100),
  })
  .strict()
  .refine(
    ({ operaciones }) => new Set(operaciones.map(({ id_operacion }) => id_operacion)).size === operaciones.length,
    'No se permiten id_operacion repetidos',
  );

export const cambiosSyncSchema = z
  .object({
    version_contrato: z.coerce.number().int().refine((valor) => valor === 1),
    desde: z.string().min(1).optional(),
    limite: z.coerce.number().int().min(1).max(500).default(500),
  })
  .strict();

export type PushSyncEntrada = z.infer<typeof pushSyncSchema>;
