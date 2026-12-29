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
// A6 M-2: la columna cantidad es INTEGER (máximo 2147483647); acotarla evita un 500.
const cantidadItem = z.number().int().positive().max(2147483647);

const itemVentaSchema = z
  .object({
    id: z.string().uuid(),
    concepto: z.string().trim().min(1).max(160),
    cantidad: cantidadItem,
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

// RF-16 CA1/CA3/CA5; contrato §2: contado exige pago {id, metodo_pago}; cliente y
// referencia opcionales. `.strict()` rechaza campos de crédito y cualquier desconocido.
const pagoContadoSchema = z
  .object({
    id: z.string().uuid(),
    metodo_pago: z.enum(['efectivo', 'transferencia']),
    referencia: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

const operacionVentaContadoSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('venta.crear'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: z
      .object({
        modalidad: z.literal('contado'),
        fecha: fechaNegocioSchema,
        items: z.array(itemVentaSchema).min(1),
        total: enteroPositivo,
        pago: pagoContadoSchema,
        // Regla vigente: toda venta nueva (contado o crédito) exige cliente registrado.
        cliente_id: z.string().uuid(),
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

const operacionEgresoCrearSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('egreso.crear'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: z
      .object({
        tipo: z.enum(['gasto', 'inversion']),
        concepto: z.string().trim().min(1).max(160),
        monto: enteroPositivo,
        fecha: fechaNegocioSchema,
      })
      .strict(),
  })
  .strict();

const operacionEgresoAnularSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('egreso.anular'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: z
      .object({
        motivo: z.string().trim().min(1).max(500),
      })
      .strict(),
  })
  .strict();

const operacionVentaAnularSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('venta.anular'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: z
      .object({
        motivo: z.string().trim().min(1).max(500),
      })
      .strict(),
  })
  .strict();

const operacionAbonoAnularSchema = z
  .object({
    id_operacion: z.string().uuid(),
    tipo: z.literal('abono.anular'),
    entidad_id: z.string().uuid(),
    creado_en: z.string().datetime({ offset: true }),
    datos: z
      .object({
        motivo: z.string().trim().min(1).max(500),
      })
      .strict(),
  })
  .strict();

export const pushSyncSchema = z
  .object({
    version_contrato: z.literal(1),
    dispositivo_id: z.string().uuid(),
    pre_corte_cesion: z.boolean().optional(),
    modo_conciliacion: z.enum(['normal', 'tardia']).optional(),
    operaciones: z
      .array(
        // RF-16: venta.crear admite dos variantes estrictas según `datos.modalidad`
        // (cada una es estricta; el discriminante de nivel superior es `tipo`).
        z.union([
          operacionClienteSchema,
          operacionVentaCreditoSchema,
          operacionVentaContadoSchema,
          operacionAbonoSchema,
          operacionEgresoCrearSchema,
          operacionEgresoAnularSchema,
          operacionVentaAnularSchema,
          operacionAbonoAnularSchema,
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
