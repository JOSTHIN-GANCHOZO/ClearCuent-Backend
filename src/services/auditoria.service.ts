import { randomUUID } from 'node:crypto';
import { Op, type Transaction } from 'sequelize';

import { AuditoriaEvento } from '../models/index.js';

const CLAVES_PROHIBIDAS =
  /pass|contrasena|secret|secreto|token|codigo_recuperacion|hash|monto|total|saldo|correo|telefono|nombre/i;

export const sanitizarMetadatosAuditoria = (
  datos?: Record<string, unknown> | null,
): Record<string, unknown> => {
  if (!datos) return {};
  const limpio: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(datos)) {
    if (CLAVES_PROHIBIDAS.test(clave)) continue;
    if (
      typeof valor === 'string' ||
      typeof valor === 'number' ||
      typeof valor === 'boolean' ||
      valor === null
    ) {
      limpio[clave] = typeof valor === 'string' ? valor.slice(0, 160) : valor;
    }
  }
  return limpio;
};

export interface EntradaAuditoria {
  actorId?: string | null | undefined;
  actorRol: 'ADMIN' | 'MERCHANT' | 'SISTEMA';
  accion: string;
  entidad: string;
  entidadId?: string | null | undefined;
  resultado: 'exito' | 'fallo' | 'bloqueado';
  motivo?: string | null | undefined;
  correlacionId?: string | null | undefined;
  metadatos?: Record<string, unknown> | null | undefined;
  transaction?: Transaction | undefined;
}

export const registrarEventoAuditoria = async (entrada: EntradaAuditoria): Promise<void> => {
  await AuditoriaEvento.create(
    {
      id: randomUUID(),
      actorId: entrada.actorId ?? null,
      actorRol: entrada.actorRol,
      accion: entrada.accion.slice(0, 64),
      entidad: entrada.entidad.slice(0, 48),
      entidadId: entrada.entidadId ? entrada.entidadId.slice(0, 64) : null,
      resultado: entrada.resultado,
      motivo: entrada.motivo ? entrada.motivo.slice(0, 300) : null,
      correlacionId: entrada.correlacionId ? entrada.correlacionId.slice(0, 64) : null,
      metadatosJson: sanitizarMetadatosAuditoria(entrada.metadatos),
      creadoEn: new Date(),
    },
    entrada.transaction ? { transaction: entrada.transaction } : undefined,
  );
};

export const registrarEventoAuditoriaSeguro = async (entrada: EntradaAuditoria): Promise<void> => {
  try {
    await registrarEventoAuditoria(entrada);
  } catch {
    // La bitácora no debe filtrar errores internos al cliente ni interrumpir respuestas de error controladas.
  }
};

export interface FiltrosAuditoria {
  pagina: number;
  limite: number;
  actorRol?: 'ADMIN' | 'MERCHANT' | 'SISTEMA' | undefined;
  accion?: string | undefined;
  entidad?: string | undefined;
  resultado?: 'exito' | 'fallo' | 'bloqueado' | undefined;
  correlacionId?: string | undefined;
  q?: string | undefined;
}

export interface EventoAuditoriaItem {
  id: string;
  actorId: string | null;
  actorRol: 'ADMIN' | 'MERCHANT' | 'SISTEMA';
  accion: string;
  entidad: string;
  entidadId: string | null;
  resultado: 'exito' | 'fallo' | 'bloqueado';
  motivo: string | null;
  correlacionId: string | null;
  metadatos: Record<string, unknown>;
  creadoEn: string;
}

export interface RespuestaAuditoriaPaginada {
  pagina: number;
  limite: number;
  total: number;
  totalPaginas: number;
  eventos: EventoAuditoriaItem[];
}

export const listarEventosAuditoria = async (
  filtros: FiltrosAuditoria,
): Promise<RespuestaAuditoriaPaginada> => {
  const where: Record<string, unknown> = {};
  if (filtros.actorRol) where.actorRol = filtros.actorRol;
  if (filtros.accion) where.accion = filtros.accion;
  if (filtros.entidad) where.entidad = filtros.entidad;
  if (filtros.resultado) where.resultado = filtros.resultado;
  if (filtros.correlacionId) where.correlacionId = filtros.correlacionId;
  if (filtros.q?.trim()) {
    const patron = `%${filtros.q.trim()}%`;
    where[Op.or as unknown as string] = [
      { accion: { [Op.iLike]: patron } },
      { entidad: { [Op.iLike]: patron } },
      { entidadId: { [Op.iLike]: patron } },
      { motivo: { [Op.iLike]: patron } },
      { correlacionId: { [Op.iLike]: patron } },
    ];
  }

  const limite = Math.min(100, Math.max(1, filtros.limite));
  const pagina = Math.max(1, filtros.pagina);
  const offset = (pagina - 1) * limite;

  const { rows, count } = await AuditoriaEvento.findAndCountAll({
    where,
    order: [['creadoEn', 'DESC']],
    limit: limite,
    offset,
  });

  return {
    pagina,
    limite,
    total: count,
    totalPaginas: Math.max(1, Math.ceil(count / limite)),
    eventos: rows.map((e) => ({
      id: e.id,
      actorId: e.actorId ?? null,
      actorRol: e.actorRol,
      accion: e.accion,
      entidad: e.entidad,
      entidadId: e.entidadId ?? null,
      resultado: e.resultado,
      motivo: e.motivo ?? null,
      correlacionId: e.correlacionId ?? null,
      metadatos: e.metadatosJson ?? {},
      creadoEn: new Date(e.creadoEn).toISOString(),
    })),
  };
};

export const obtenerDetalleEventoAuditoria = async (
  id: string,
): Promise<EventoAuditoriaItem | null> => {
  const e = await AuditoriaEvento.findByPk(id);
  if (!e) return null;
  return {
    id: e.id,
    actorId: e.actorId ?? null,
    actorRol: e.actorRol,
    accion: e.accion,
    entidad: e.entidad,
    entidadId: e.entidadId ?? null,
    resultado: e.resultado,
    motivo: e.motivo ?? null,
    correlacionId: e.correlacionId ?? null,
    metadatos: e.metadatosJson ?? {},
    creadoEn: new Date(e.creadoEn).toISOString(),
  };
};
