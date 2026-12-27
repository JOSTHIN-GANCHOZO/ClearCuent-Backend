import { randomUUID } from 'node:crypto';
import { Op } from 'sequelize';

import { SolicitudMejora, Usuario } from '../models/index.js';
import type {
  ActualizarEstadoSolicitudEntrada,
  CrearSolicitudEntrada,
  ListarSolicitudesAdminQuery,
} from '../schemas/solicitudMejora.schema.js';

export type CodigoErrorSolicitud =
  | 'datos_invalidos'
  | 'limite_solicitudes_diario'
  | 'solicitud_no_encontrada';

export class ErrorSolicitudMejora extends Error {
  constructor(public readonly codigo: CodigoErrorSolicitud) {
    super(codigo);
  }
}

const LIMITE_DIARIO = 3;

const serializarSolicitud = (s: SolicitudMejora) => ({
  id: s.id,
  usuario_id: s.usuarioId,
  categoria: s.categoria,
  titulo: s.titulo,
  descripcion: s.descripcion,
  estado: s.estado,
  nota_admin: s.notaAdmin,
  creado_en: s.creadoEn.toISOString(),
  actualizado_en: s.actualizadoEn.toISOString(),
});

export const listarMisSolicitudes = async (usuarioId: string) => {
  const filas = await SolicitudMejora.findAll({
    where: { usuarioId },
    order: [['creadoEn', 'DESC']],
    limit: 50,
  });
  return { solicitudes: filas.map(serializarSolicitud) };
};

export const crearSolicitud = async (usuarioId: string, datos: CrearSolicitudEntrada) => {
  const hace24Horas = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recientes = await SolicitudMejora.count({
    where: {
      usuarioId,
      creadoEn: { [Op.gte]: hace24Horas },
    },
  });
  if (recientes >= LIMITE_DIARIO) {
    throw new ErrorSolicitudMejora('limite_solicitudes_diario');
  }

  const ahora = new Date();
  const creada = await SolicitudMejora.create({
    id: randomUUID(),
    usuarioId,
    categoria: datos.categoria,
    titulo: datos.titulo,
    descripcion: datos.descripcion,
    estado: 'pendiente',
    notaAdmin: null,
    creadoEn: ahora,
    actualizadoEn: ahora,
  });
  return { solicitud: serializarSolicitud(creada) };
};

export const listarSolicitudesAdmin = async (query: ListarSolicitudesAdminQuery) => {
  const offset = (query.pagina - 1) * query.limite;

  const { count, rows } = await SolicitudMejora.findAndCountAll({
    ...(query.estado === 'todas' ? {} : { where: { estado: query.estado } }),
    order: [['creadoEn', 'DESC']],
    limit: query.limite,
    offset,
  });

  const usuarioIds = Array.from(new Set(rows.map((r) => r.usuarioId)));
  const usuarios =
    usuarioIds.length > 0
      ? await Usuario.findAll({
          where: { id: usuarioIds },
          attributes: ['id', 'nombre', 'negocio', 'correo'],
        })
      : [];
  const mapaUsuarios = new Map(usuarios.map((u) => [u.id, u]));

  return {
    solicitudes: rows.map((s) => {
      const u = mapaUsuarios.get(s.usuarioId);
      return {
        ...serializarSolicitud(s),
        comerciante_nombre: u?.nombre ?? 'Comerciante',
        comerciante_negocio: u?.negocio ?? 'Sin negocio',
        comerciante_correo: u?.correo ?? '',
      };
    }),
    total: count,
    pagina: query.pagina,
    limite: query.limite,
  };
};

export const actualizarEstadoSolicitudAdmin = async (
  id: string,
  datos: ActualizarEstadoSolicitudEntrada,
) => {
  const solicitud = await SolicitudMejora.findByPk(id);
  if (!solicitud) {
    throw new ErrorSolicitudMejora('solicitud_no_encontrada');
  }

  solicitud.estado = datos.estado;
  solicitud.notaAdmin = datos.nota_admin ?? null;
  solicitud.actualizadoEn = new Date();
  await solicitud.save();

  return { solicitud: serializarSolicitud(solicitud) };
};
