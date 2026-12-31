import { z } from 'zod';

const MAX_BYTES_IMAGEN = 2 * 1024 * 1024;
const enteroPositivo = z
  .number({ message: 'El precio debe ser numérico en centavos' })
  .int('El precio debe expresarse en centavos enteros')
  .positive('El precio debe ser mayor a cero')
  .max(Number.MAX_SAFE_INTEGER, 'El precio excede el límite permitido');

const stockOpcional = z
  .number({ message: 'El stock debe ser numérico entero' })
  .int('El stock debe ser un número entero')
  .min(0, 'El stock no puede ser negativo')
  .max(2147483647, 'El stock excede el límite permitido')
  .nullable()
  .optional();

const codigoOpcional = z
  .string()
  .trim()
  .max(60, 'El código no puede superar los 60 caracteres')
  .transform((v) => (v.length === 0 ? null : v))
  .nullable()
  .optional();

const costoOpcional = z
  .number({ message: 'El precio de importe debe ser numérico en centavos' })
  .int('El precio de importe debe expresarse en centavos enteros')
  .min(0, 'El precio de importe no puede ser negativo')
  .max(Number.MAX_SAFE_INTEGER, 'El precio de importe excede el límite permitido')
  .nullable()
  .optional();

export const crearProductoSchema = z
  .object({
    codigo: codigoOpcional,
    nombre: z
      .string({ message: 'El nombre es obligatorio' })
      .trim()
      .min(1, 'El nombre no puede estar vacío')
      .max(120, 'El nombre no puede superar los 120 caracteres'),
    precio: enteroPositivo,
    precio_costo: costoOpcional,
    categoria: z
      .string()
      .trim()
      .min(1, 'La categoría no puede estar vacía')
      .max(80, 'La categoría no puede superar los 80 caracteres')
      .nullable()
      .optional(),
    stock: stockOpcional,
    stock_minimo: stockOpcional,
  })
  .strict();

export const editarProductoSchema = z
  .object({
    codigo: codigoOpcional,
    nombre: z
      .string()
      .trim()
      .min(1, 'El nombre no puede estar vacío')
      .max(120, 'El nombre no puede superar los 120 caracteres')
      .optional(),
    precio: enteroPositivo.optional(),
    precio_costo: costoOpcional,
    categoria: z
      .string()
      .trim()
      .min(1, 'La categoría no puede estar vacía')
      .max(80, 'La categoría no puede superar los 80 caracteres')
      .nullable()
      .optional(),
    activo: z.boolean().optional(),
    stock: stockOpcional,
    stock_minimo: stockOpcional,
  })
  .strict()
  .refine(
    (datos) =>
      datos.codigo !== undefined ||
      datos.nombre !== undefined ||
      datos.precio !== undefined ||
      datos.precio_costo !== undefined ||
      datos.categoria !== undefined ||
      datos.activo !== undefined ||
      datos.stock !== undefined ||
      datos.stock_minimo !== undefined,
    'Debes enviar al menos un campo para actualizar',
  );

export const listarProductosQuerySchema = z
  .object({
    busqueda: z.string().trim().max(120).optional(),
    estado: z.enum(['activos', 'inactivos', 'todos']).default('todos'),
    categoria: z.string().trim().max(80).optional(),
    pagina: z.coerce.number().int().min(1).optional(),
    limite: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

export const importarProductosSchema = z
  .object({
    productos: z.array(crearProductoSchema).min(1).max(500),
  })
  .strict();

export const subirImagenProductoSchema = z
  .object({
    mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    contenido_base64: z.string().min(1),
  })
  .strict()
  .superRefine((datos, ctx) => {
    const limpio = datos.contenido_base64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(limpio, 'base64');
    if (buffer.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'Imagen vacía', path: ['contenido_base64'] });
      return;
    }
    if (buffer.length > MAX_BYTES_IMAGEN) {
      ctx.addIssue({
        code: 'custom',
        message: 'La imagen no debe superar los 2 MB',
        path: ['contenido_base64'],
      });
      return;
    }

    const esJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const esPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a;
    const esWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    const coincide =
      (datos.mime_type === 'image/jpeg' && esJpeg) ||
      (datos.mime_type === 'image/png' && esPng) ||
      (datos.mime_type === 'image/webp' && esWebp);

    if (!coincide) {
      ctx.addIssue({
        code: 'custom',
        message: 'El contenido del archivo no coincide con el formato de imagen declarado',
        path: ['contenido_base64'],
      });
    }
  });
