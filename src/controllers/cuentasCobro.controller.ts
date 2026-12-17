import type { Request, Response } from 'express';
import { obtenerIdentidadAcceso } from '../middleware/auth.middleware.js';
import { crearSchema, editarSchema, idSchema } from '../schemas/cuentaCobro.schema.js';
import * as servicio from '../services/cuentasCobro.service.js';
const error = (res: Response, status: number, codigo: string, mensaje: string) =>
  res.status(status).json({ error: { codigo, mensaje, detalles: [] } });
const invalido = (res: Response) =>
  error(res, 400, 'datos_invalidos', 'Los datos enviados no son válidos');
const ausente = (res: Response) =>
  error(res, 404, 'registro_inexistente', 'La cuenta no está disponible');
const consultaVacia = (req: Request) => Object.keys(req.query).length === 0;
export async function listar(req: Request, res: Response) {
  if (!consultaVacia(req) || req.body !== undefined) return invalido(res);
  return res.json({ cuentas: await servicio.listar(obtenerIdentidadAcceso(res).usuarioId) });
}
export async function crear(req: Request, res: Response) {
  const d = crearSchema.safeParse(req.body);
  if (!consultaVacia(req) || !d.success) {
    const msg = !d.success
      ? (d.error.issues[0]?.message ?? 'Los datos enviados no son válidos')
      : 'Los datos enviados no son válidos';
    return error(res, 400, 'datos_invalidos', msg);
  }
  const cuenta = await servicio.crear(obtenerIdentidadAcceso(res).usuarioId, d.data);
  return cuenta
    ? res.status(201).json({ cuenta })
    : error(res, 409, 'limite_cuentas_cobro', 'Puedes registrar hasta cinco cuentas de cobro');
}
export async function editar(req: Request, res: Response) {
  const id = idSchema.safeParse(req.params.id),
    d = editarSchema.safeParse(req.body);
  if (!consultaVacia(req) || !id.success || !d.success) return invalido(res);
  const cuenta = await servicio.editar(obtenerIdentidadAcceso(res).usuarioId, id.data, d.data);
  return cuenta ? res.json({ cuenta }) : ausente(res);
}
export async function eliminar(req: Request, res: Response) {
  const id = idSchema.safeParse(req.params.id);
  if (!consultaVacia(req) || !id.success || req.body !== undefined) return invalido(res);
  return (await servicio.eliminar(obtenerIdentidadAcceso(res).usuarioId, id.data))
    ? res.status(204).end()
    : ausente(res);
}
