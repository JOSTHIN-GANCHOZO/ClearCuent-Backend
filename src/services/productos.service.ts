import { randomUUID } from 'node:crypto';
import { Op } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { Producto, VentaItem } from '../models/index.js';
import {
  eliminarObjetoR2,
  subirImagenProductoR2,
  type MimeImagenProducto,
} from './almacenamientoR2.service.js';
import {
  verificarControlMutacion,
  type ContextoControlMutacion,
} from './controlOperaciones.service.js';

export class ErrorProducto extends Error {
  constructor(
    public readonly codigo: 'producto_no_disponible' | 'producto_con_ventas' | 'codigo_duplicado',
  ) {
    super(codigo);
  }
}

export const serializarProducto = (producto: Producto) => ({
  id: producto.id,
  usuario_id: producto.usuarioId,
  codigo: producto.codigo ?? null,
  nombre: producto.nombre,
  precio: Number(producto.precio),
  precio_costo:
    producto.precioCosto === null || producto.precioCosto === undefined
      ? null
      : Number(producto.precioCosto),
  categoria: producto.categoria,
  activo: producto.activo,
  stock: producto.stock === null || producto.stock === undefined ? null : Number(producto.stock),
  stock_minimo:
    producto.stockMinimo === null || producto.stockMinimo === undefined
      ? null
      : Number(producto.stockMinimo),
  imagen_url: producto.imagenUrl,
  creado_en: producto.creadoEn.toISOString(),
  actualizado_en: producto.actualizadoEn.toISOString(),
});

export const listarProductos = async (
  usuarioId: string,
  filtros: {
    busqueda?: string | undefined;
    estado: 'activos' | 'inactivos' | 'todos';
    categoria?: string | undefined;
    pagina?: number | undefined;
    limite?: number | undefined;
  },
) => {
  const where: Record<string, unknown> = { usuarioId };
  if (filtros.estado === 'activos') where.activo = true;
  if (filtros.estado === 'inactivos') where.activo = false;
  if (filtros.categoria?.trim()) where.categoria = filtros.categoria.trim();
  if (filtros.busqueda?.trim()) {
    const patron = `%${filtros.busqueda.trim()}%`;
    where[Op.or as unknown as string] = [
      { nombre: { [Op.iLike]: patron } },
      { codigo: { [Op.iLike]: patron } },
    ];
  }

  const limite =
    typeof filtros.limite === 'number' && filtros.limite > 0
      ? Math.min(200, Math.floor(filtros.limite))
      : undefined;
  const pagina =
    typeof filtros.pagina === 'number' && filtros.pagina > 0 ? Math.floor(filtros.pagina) : 1;

  const filas = await Producto.findAll({
    where,
    order: [
      ['activo', 'DESC'],
      ['nombre', 'ASC'],
      ['id', 'ASC'],
    ],
    ...(limite ? { limit: limite, offset: (pagina - 1) * limite } : {}),
  });
  return filas.map(serializarProducto);
};

export const listarProductosPaginado = async (
  usuarioId: string,
  filtros: {
    busqueda?: string | undefined;
    estado: 'activos' | 'inactivos' | 'todos';
    categoria?: string | undefined;
    pagina?: number | undefined;
    limite?: number | undefined;
  },
) => {
  const where: Record<string, unknown> = { usuarioId };
  if (filtros.estado === 'activos') where.activo = true;
  if (filtros.estado === 'inactivos') where.activo = false;
  if (filtros.categoria?.trim()) where.categoria = filtros.categoria.trim();
  if (filtros.busqueda?.trim()) {
    const patron = `%${filtros.busqueda.trim()}%`;
    where[Op.or as unknown as string] = [
      { nombre: { [Op.iLike]: patron } },
      { codigo: { [Op.iLike]: patron } },
    ];
  }

  const limite =
    typeof filtros.limite === 'number' && filtros.limite > 0
      ? Math.min(200, Math.floor(filtros.limite))
      : 50;
  const pagina =
    typeof filtros.pagina === 'number' && filtros.pagina > 0 ? Math.floor(filtros.pagina) : 1;

  const { rows, count } = await Producto.findAndCountAll({
    where,
    order: [
      ['activo', 'DESC'],
      ['nombre', 'ASC'],
      ['id', 'ASC'],
    ],
    limit: limite,
    offset: (pagina - 1) * limite,
  });

  return {
    productos: rows.map(serializarProducto),
    paginacion: {
      pagina,
      limite,
      totalRegistros: count,
      totalPaginas: count === 0 ? 0 : Math.ceil(count / limite),
    },
  };
};

const verificarCodigoUnico = async (
  usuarioId: string,
  codigo: string | null | undefined,
  excluirId?: string,
): Promise<string | null> => {
  const limpio = codigo?.trim() || null;
  if (!limpio) return null;
  const existente = await Producto.findOne({
    attributes: ['id'],
    where: {
      usuarioId,
      codigo: { [Op.iLike]: limpio },
      ...(excluirId ? { id: { [Op.ne]: excluirId } } : {}),
    },
  });
  if (existente) throw new ErrorProducto('codigo_duplicado');
  return limpio;
};

export const crearProducto = async (
  usuarioId: string,
  datos: {
    codigo?: string | null | undefined;
    nombre: string;
    precio: number;
    precio_costo?: number | null | undefined;
    categoria?: string | null | undefined;
    stock?: number | null | undefined;
    stock_minimo?: number | null | undefined;
  },
  contextoControl?: ContextoControlMutacion,
) => {
  const codigoLimpio = await verificarCodigoUnico(usuarioId, datos.codigo);
  const ahora = new Date();
  const tieneStock = datos.stock !== null && datos.stock !== undefined;
  const producto = await obtenerBaseDatos().transaction(async (transaction) => {
    if (tieneStock) {
      await verificarControlMutacion(usuarioId, contextoControl, transaction);
    }
    return Producto.create(
      {
        id: randomUUID(),
        usuarioId,
        codigo: codigoLimpio,
        nombre: datos.nombre.trim(),
        precio: datos.precio,
        precioCosto: datos.precio_costo ?? null,
        categoria: datos.categoria?.trim() || null,
        activo: true,
        stock: datos.stock ?? null,
        stockMinimo: tieneStock ? (datos.stock_minimo ?? null) : null,
        imagenClave: null,
        imagenUrl: null,
        creadoEn: ahora,
        actualizadoEn: ahora,
      },
      { transaction },
    );
  });
  return serializarProducto(producto);
};

export const importarProductos = async (
  usuarioId: string,
  items: {
    codigo?: string | null | undefined;
    nombre: string;
    precio: number;
    precio_costo?: number | null | undefined;
    categoria?: string | null | undefined;
    stock?: number | null | undefined;
    stock_minimo?: number | null | undefined;
  }[],
  contextoControl?: ContextoControlMutacion,
) => {
  const ahora = new Date();
  const incluyeStock = items.some((item) => item.stock !== null && item.stock !== undefined);
  const creados = await obtenerBaseDatos().transaction(async (transaction) => {
    if (incluyeStock) {
      await verificarControlMutacion(usuarioId, contextoControl, transaction);
    }
    const registros = items.map((item) => ({
      id: randomUUID(),
      usuarioId,
      codigo: item.codigo?.trim() || null,
      nombre: item.nombre.trim(),
      precio: item.precio,
      precioCosto: item.precio_costo ?? null,
      categoria: item.categoria?.trim() || null,
      activo: true,
      stock: item.stock ?? null,
      stockMinimo: item.stock !== null && item.stock !== undefined ? (item.stock_minimo ?? null) : null,
      imagenClave: null,
      imagenUrl: null,
      creadoEn: ahora,
      actualizadoEn: ahora,
    }));
    return Producto.bulkCreate(registros, { transaction });
  });
  return creados.map(serializarProducto);
};

export const editarProducto = async (
  usuarioId: string,
  productoId: string,
  datos: {
    codigo?: string | null | undefined;
    nombre?: string | undefined;
    precio?: number | undefined;
    precio_costo?: number | null | undefined;
    categoria?: string | null | undefined;
    activo?: boolean | undefined;
    stock?: number | null | undefined;
    stock_minimo?: number | null | undefined;
  },
  contextoControl?: ContextoControlMutacion,
) =>
  obtenerBaseDatos().transaction(async (transaction) => {
    const producto = await Producto.findOne({
      where: { id: productoId, usuarioId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!producto) throw new ErrorProducto('producto_no_disponible');

    const stockActual =
      producto.stock === null || producto.stock === undefined ? null : Number(producto.stock);
    const stockMinActual =
      producto.stockMinimo === null || producto.stockMinimo === undefined
        ? null
        : Number(producto.stockMinimo);
    const cambiaStock =
      (datos.stock !== undefined && datos.stock !== stockActual) ||
      (datos.stock_minimo !== undefined && datos.stock_minimo !== stockMinActual);
    if (cambiaStock) {
      await verificarControlMutacion(usuarioId, contextoControl, transaction);
    }

    if (datos.codigo !== undefined) {
      producto.codigo = await verificarCodigoUnico(usuarioId, datos.codigo, productoId);
    }
    if (datos.nombre !== undefined) producto.nombre = datos.nombre.trim();
    if (datos.precio !== undefined) producto.precio = datos.precio;
    if (datos.precio_costo !== undefined) producto.precioCosto = datos.precio_costo;
    if (datos.categoria !== undefined) producto.categoria = datos.categoria?.trim() || null;
    if (datos.activo !== undefined) producto.activo = datos.activo;
    if (datos.stock !== undefined) {
      producto.stock = datos.stock;
      if (datos.stock === null) producto.stockMinimo = null;
    }
    if (datos.stock_minimo !== undefined && producto.stock !== null) {
      producto.stockMinimo = datos.stock_minimo;
    }
    producto.actualizadoEn = new Date();

    await producto.save({ transaction });
    return serializarProducto(producto);
  });

// RN 5.1.3: un producto con ventas no se elimina, solo se desactiva.
export const eliminarProducto = async (usuarioId: string, productoId: string): Promise<void> => {
  const producto = await Producto.findOne({ where: { id: productoId, usuarioId } });
  if (!producto) throw new ErrorProducto('producto_no_disponible');

  const tieneVentas = await VentaItem.findOne({
    attributes: ['id'],
    where: { usuarioId, productoId },
  });
  if (tieneVentas) throw new ErrorProducto('producto_con_ventas');

  const claveAnterior = producto.imagenClave;
  await producto.destroy();
  await eliminarObjetoR2(claveAnterior);
};

export const subirImagenProducto = async (
  usuarioId: string,
  productoId: string,
  mimeType: MimeImagenProducto,
  contenidoBase64: string,
) => {
  const producto = await Producto.findOne({ where: { id: productoId, usuarioId } });
  if (!producto) throw new ErrorProducto('producto_no_disponible');

  const limpio = contenidoBase64.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(limpio, 'base64');
  const { clave, url } = await subirImagenProductoR2(usuarioId, productoId, mimeType, buffer);

  const claveAnterior = producto.imagenClave;
  producto.imagenClave = clave;
  producto.imagenUrl = url;
  producto.actualizadoEn = new Date();
  await producto.save();

  if (claveAnterior && claveAnterior !== clave) {
    await eliminarObjetoR2(claveAnterior);
  }
  return serializarProducto(producto);
};

export const quitarImagenProducto = async (usuarioId: string, productoId: string) => {
  const producto = await Producto.findOne({ where: { id: productoId, usuarioId } });
  if (!producto) throw new ErrorProducto('producto_no_disponible');

  const claveAnterior = producto.imagenClave;
  producto.imagenClave = null;
  producto.imagenUrl = null;
  producto.actualizadoEn = new Date();
  await producto.save();

  await eliminarObjetoR2(claveAnterior);
  return serializarProducto(producto);
};
