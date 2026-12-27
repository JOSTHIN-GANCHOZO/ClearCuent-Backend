import { z } from 'zod';

export const crearSolicitudSchema = z.object({
  categoria: z.enum(['nueva_funcion', 'mejora', 'fallo']),
  titulo: z.string().trim().min(3).max(120),
  descripcion: z.string().trim().min(10).max(1000),
});

export const actualizarEstadoSolicitudSchema = z.object({
  estado: z.enum(['pendiente', 'en_revision', 'implementada', 'descartada']),
  nota_admin: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : (v ?? null))),
});

export const listarSolicitudesAdminQuerySchema = z.object({
  estado: z
    .enum(['todas', 'pendiente', 'en_revision', 'implementada', 'descartada'])
    .default('todas'),
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(100).default(20),
});

export type CrearSolicitudEntrada = z.infer<typeof crearSolicitudSchema>;
export type ActualizarEstadoSolicitudEntrada = z.infer<typeof actualizarEstadoSolicitudSchema>;
export type ListarSolicitudesAdminQuery = z.infer<typeof listarSolicitudesAdminQuerySchema>;
