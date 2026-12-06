import { z } from 'zod';

import { datosClienteSchema } from './cliente.schema.js';
import { esFechaNegocioValida } from '../utils/cronogramaCuotas.js';

const operacionClienteSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('cliente.crear'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: datosClienteSchema,
  })
  .strict();

// RN 5.2.7: no basta la forma; se rechazan días inexistentes del calendario.
const fechaNegocioSchema = z.string().refine(esFechaNegocioValida);
const enteroPositivo = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const itemVentaSchema = z
  .object({
    id: z.string().uuid(),
    concepto: z.string().trim().min(1).max(160),
    cantidad: enteroPositivo,
    precio_unitario: enteroPositivo,
    producto_id: z.string().uuid().optional(),
  })
  .strict();

const cuotaVentaSchema = z
  .object({
    id: z.string().uuid(),
    numero: z.number().int().min(1).max(12),
    fecha_vencimiento: fechaNegocioSchema,
    monto: enteroPositivo,
  })
  .strict();

const pagoInicialSchema = z
  .object({
    id: z.string().uuid(),
    monto: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    metodo_pago: z.enum(['efectivo', 'transferencia']),
    referencia: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

const operacionVentaCreditoSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('venta.crear'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: z
      .object({
        modalidad: z.literal('credito'),
        fecha: fechaNegocioSchema,
        items: z.array(itemVentaSchema).min(1),
        total: enteroPositivo,
        cliente_id: z.string().uuid(),
        numero_cuotas: z.number().int().min(1).max(12),
        frecuencia: z.enum(['semanal', 'quincenal', 'mensual']),
        fecha_primera_cuota: fechaNegocioSchema,
        cuotas: z.array(cuotaVentaSchema).min(1).max(12),
        pago_inicial: pagoInicialSchema.optional(),
        codigo_provisional: z
          .string()
          .regex(/^P-\d{6}$/)
          .optional(),
      })
      .strict(),
  })
  .strict();

const operacionAbonoSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('abono.crear'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: z
      .object({
        venta_id: z.string().uuid(),
        // RF-22 CA1; RN 5.3.2: dinero entero y estrictamente mayor que cero.
        monto: enteroPositivo,
        fecha: fechaNegocioSchema,
        metodo_pago: z.enum(['efectivo', 'transferencia']),
        referencia: z.string().trim().min(1).max(120).optional(),
        codigo_provisional: z
          .string()
          .regex(/^P-\d{6}$/)
          .optional(),
      })
      .strict(),
  })
  .strict();

export const pushSyncSchema = z
  .object({
    version_contrato: z.literal(1),
    dispositivo_id: z.string().uuid(),
    operaciones: z
      .array(
        z.discriminatedUnion('tipo', [
          operacionClienteSchema,
          operacionVentaCreditoSchema,
          operacionAbonoSchema,
        ]),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    ({ operaciones }) =>
      new Set(operaciones.map(({ id_operacion }) => id_operacion)).size === operaciones.length,
    'No se permiten id_operacion repetidos',
  );

export const cambiosSyncSchema = z
  .object({
    version_contrato: z.coerce
      .number()
      .int()
      .refine((valor) => valor === 1),
    desde: z.string().min(1).optional(),
    limite: z.coerce.number().int().min(1).max(500).default(500),
  })
  .strict();

export type PushSyncEntrada = z.infer<typeof pushSyncSchema>;
