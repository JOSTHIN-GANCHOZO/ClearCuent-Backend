import { QueryTypes } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { Usuario } from '../models/index.js';

export type PeriodoEstadisticasAdmin = 'diario' | 'semanal' | 'mensual';

export interface PuntoEstadisticaRegistro {
  inicio: string;
  fin: string;
  total: number;
}

export interface EstadisticasRegistrosAdmin {
  periodo: PeriodoEstadisticasAdmin;
  zona: 'America/Guayaquil';
  desde: string;
  hasta: string;
  puntos: PuntoEstadisticaRegistro[];
}

export interface ResumenAdmin {
  totalComerciantes: number;
  generadoEn: string;
}

export interface CuentaComercianteAdmin {
  id: string;
  nombre: string;
  negocio: string;
  esCuentaPrueba: boolean;
  fechaRegistro: string;
}

export interface MetricaCohorteRetencion {
  dia: 7 | 30;
  elegibles: number;
  activos: number;
  porcentaje: number | null;
  sinDatosSuficientes: boolean;
}

export interface MetricasPilotoAdmin {
  zona: 'America/Guayaquil';
  fechaCorte: string;
  generadoEn: string;
  totalComerciantesValidos: number;
  cuentasPruebaExcluidas: number;
  activos7d: number;
  activos30d: number;
  primeraVenta: {
    conVenta: number;
    total: number;
    porcentaje: number;
  };
  retencionD7: MetricaCohorteRetencion;
  retencionD30: MetricaCohorteRetencion;
  canal: {
    estado: 'sin_atribuir';
    etiqueta: 'Sin atribuir';
    nota: string;
  };
}

export interface ListaCuentasAdmin {
  datos: CuentaComercianteAdmin[];
  paginacion: {
    pagina: number;
    limite: number;
    totalRegistros: number;
    totalPaginas: number;
  };
}

const ZONA_HORARIA = 'America/Guayaquil' as const;
const TTL_CACHE_ADMIN_MS = 60_000;

type EntradaCacheAdmin<T> = {
  expiraEn: number;
  valor: T;
};

const cacheEstadisticasAdmin = new Map<
  PeriodoEstadisticasAdmin,
  EntradaCacheAdmin<EstadisticasRegistrosAdmin>
>();
let cachePilotoAdmin: EntradaCacheAdmin<MetricasPilotoAdmin> | null = null;

const usaCacheAdmin = (): boolean => process.env.NODE_ENV !== 'test';

export const limpiarCacheAdmin = (): void => {
  cacheEstadisticasAdmin.clear();
  cachePilotoAdmin = null;
};

const formateadorFechaGuayaquil = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const obtenerFechaLocal = (fecha: Date): string => formateadorFechaGuayaquil.format(fecha);

const parsearFechaIso = (fechaIso: string): { anio: number; mes: number; dia: number } => {
  const [anioStr, mesStr, diaStr] = fechaIso.split('-');
  return {
    anio: Number(anioStr),
    mes: Number(mesStr),
    dia: Number(diaStr),
  };
};

const formatearYmd = (anio: number, mes: number, dia: number): string =>
  `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

const sumarDiasYmd = (fechaIso: string, dias: number): string => {
  const { anio, mes, dia } = parsearFechaIso(fechaIso);
  const dt = new Date(Date.UTC(anio, mes - 1, dia + dias));
  return formatearYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
};

const obtenerDiaSemanaLunesCero = (fechaIso: string): number => {
  const { anio, mes, dia } = parsearFechaIso(fechaIso);
  const dt = new Date(Date.UTC(anio, mes - 1, dia));
  return (dt.getUTCDay() + 6) % 7;
};

const ultimoDiaMes = (anio: number, mes: number): number => new Date(Date.UTC(anio, mes, 0)).getUTCDate();

const construirVentanas = (
  periodo: PeriodoEstadisticasAdmin,
  hoyLocal: string,
): PuntoEstadisticaRegistro[] => {
  if (periodo === 'diario') {
    const puntos: PuntoEstadisticaRegistro[] = [];
    for (let i = 29; i >= 0; i -= 1) {
      const dia = sumarDiasYmd(hoyLocal, -i);
      puntos.push({ inicio: dia, fin: dia, total: 0 });
    }
    return puntos;
  }

  if (periodo === 'semanal') {
    const desplazamientoLunes = obtenerDiaSemanaLunesCero(hoyLocal);
    const lunesActual = sumarDiasYmd(hoyLocal, -desplazamientoLunes);
    const puntos: PuntoEstadisticaRegistro[] = [];
    for (let i = 11; i >= 0; i -= 1) {
      const inicio = sumarDiasYmd(lunesActual, -i * 7);
      const fin = sumarDiasYmd(inicio, 6);
      puntos.push({ inicio, fin, total: 0 });
    }
    return puntos;
  }

  const { anio: anioActual, mes: mesActual } = parsearFechaIso(hoyLocal);
  const puntos: PuntoEstadisticaRegistro[] = [];
  for (let i = 11; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(anioActual, mesActual - 1 - i, 1));
    const anio = dt.getUTCFullYear();
    const mes = dt.getUTCMonth() + 1;
    const inicio = formatearYmd(anio, mes, 1);
    const fin = formatearYmd(anio, mes, ultimoDiaMes(anio, mes));
    puntos.push({ inicio, fin, total: 0 });
  }
  return puntos;
};

export const obtenerResumenAdmin = async (): Promise<ResumenAdmin> => {
  const totalComerciantes = await Usuario.count({
    where: { rol: 'MERCHANT', esCuentaPrueba: false },
  });

  return {
    totalComerciantes,
    generadoEn: new Date().toISOString(),
  };
};

export const obtenerEstadisticasRegistrosAdmin = async (
  periodo: PeriodoEstadisticasAdmin,
): Promise<EstadisticasRegistrosAdmin> => {
  const ahoraMs = Date.now();
  if (usaCacheAdmin()) {
    const enCache = cacheEstadisticasAdmin.get(periodo);
    if (enCache && enCache.expiraEn > ahoraMs) {
      return enCache.valor;
    }
  }

  const hoyLocal = obtenerFechaLocal(new Date());
  const puntos = construirVentanas(periodo, hoyLocal);
  const desde = puntos[0]?.inicio ?? hoyLocal;
  const hasta = puntos[puntos.length - 1]?.fin ?? hoyLocal;

  const desdeUtc = new Date(`${desde}T00:00:00.000-05:00`);
  const hastaUtc = new Date(`${hasta}T23:59:59.999-05:00`);

  // R-08: agrupacion SQL por fecha local en lugar de cargar todos los usuarios en memoria
  const filas = await obtenerBaseDatos().query<{ fecha: string; total: number }>(
    `SELECT
       to_char(creado_en AT TIME ZONE :zona, 'YYYY-MM-DD') AS fecha,
       COUNT(*)::int AS total
     FROM usuarios
     WHERE rol = 'MERCHANT'
       AND es_cuenta_prueba = false
       AND creado_en BETWEEN :desdeUtc AND :hastaUtc
     GROUP BY 1`,
    {
      replacements: { zona: ZONA_HORARIA, desdeUtc, hastaUtc },
      type: QueryTypes.SELECT,
    },
  );

  const conteoPorDia = new Map<string, number>();
  for (const fila of filas) {
    conteoPorDia.set(fila.fecha, Number(fila.total));
  }

  if (periodo === 'diario') {
    for (const punto of puntos) {
      punto.total = conteoPorDia.get(punto.inicio) ?? 0;
    }
  } else {
    for (const [fechaDia, cantidad] of conteoPorDia.entries()) {
      const punto = puntos.find((p) => fechaDia >= p.inicio && fechaDia <= p.fin);
      if (punto) {
        punto.total += cantidad;
      }
    }
  }

  const resultado: EstadisticasRegistrosAdmin = {
    periodo,
    zona: ZONA_HORARIA,
    desde,
    hasta,
    puntos,
  };
  if (usaCacheAdmin()) {
    cacheEstadisticasAdmin.set(periodo, {
      expiraEn: ahoraMs + TTL_CACHE_ADMIN_MS,
      valor: resultado,
    });
  }
  return resultado;
};

export const listarCuentasAdmin = async (
  pagina: number,
  limite: number,
): Promise<ListaCuentasAdmin> => {
  const offset = (pagina - 1) * limite;
  const { rows, count } = await Usuario.findAndCountAll({
    where: { rol: 'MERCHANT' },
    attributes: ['id', 'nombre', 'negocio', 'esCuentaPrueba', 'creadoEn'],
    order: [
      ['creadoEn', 'DESC'],
      ['id', 'DESC'],
    ],
    limit: limite,
    offset,
  });

  return {
    datos: rows.map((usuario) => ({
      id: usuario.id,
      nombre: usuario.nombre,
      negocio: usuario.negocio,
      esCuentaPrueba: Boolean(usuario.esCuentaPrueba),
      fechaRegistro: usuario.creadoEn.toISOString(),
    })),
    paginacion: {
      pagina,
      limite,
      totalRegistros: count,
      totalPaginas: count === 0 ? 0 : Math.ceil(count / limite),
    },
  };
};

export interface EntradaComerciantePiloto {
  id: string;
  esCuentaPrueba: boolean;
  creadoEn: Date;
}

export interface EntradaOperacionPiloto {
  usuarioId: string;
  fecha: string;
  esVenta: boolean;
}

// B.1 (T-03): cálculo puro y determinista de indicadores agregados del piloto sin datos privados.
export const calcularMetricasPiloto = (
  comerciantes: EntradaComerciantePiloto[],
  operaciones: EntradaOperacionPiloto[],
  ahora = new Date(),
): MetricasPilotoAdmin => {
  const hoyLocal = obtenerFechaLocal(ahora);
  const inicio7d = sumarDiasYmd(hoyLocal, -6);
  const inicio30d = sumarDiasYmd(hoyLocal, -29);

  const validos = comerciantes.filter((c) => !c.esCuentaPrueba);
  const idsValidos = new Set(validos.map((c) => c.id));
  const cuentasPruebaExcluidas = comerciantes.length - validos.length;

  const activos7dSet = new Set<string>();
  const activos30dSet = new Set<string>();
  const conVentaSet = new Set<string>();
  const fechasPorUsuario = new Map<string, Set<string>>();

  for (const op of operaciones) {
    if (!idsValidos.has(op.usuarioId)) continue;
    if (op.fecha >= inicio7d && op.fecha <= hoyLocal) {
      activos7dSet.add(op.usuarioId);
    }
    if (op.fecha >= inicio30d && op.fecha <= hoyLocal) {
      activos30dSet.add(op.usuarioId);
    }
    if (op.esVenta) {
      conVentaSet.add(op.usuarioId);
    }
    let setFechas = fechasPorUsuario.get(op.usuarioId);
    if (!setFechas) {
      setFechas = new Set<string>();
      fechasPorUsuario.set(op.usuarioId, setFechas);
    }
    setFechas.add(op.fecha);
  }

  const calcularCohorte = (dia: 7 | 30): MetricaCohorteRetencion => {
    let elegibles = 0;
    let activos = 0;
    for (const c of validos) {
      const fechaRegistro = obtenerFechaLocal(new Date(c.creadoEn));
      const fechaObjetivo = sumarDiasYmd(fechaRegistro, dia);
      // Solo es elegible cuando su día de observación ya terminó (fechaObjetivo < hoyLocal).
      if (fechaObjetivo < hoyLocal) {
        elegibles += 1;
        if (fechasPorUsuario.get(c.id)?.has(fechaObjetivo)) {
          activos += 1;
        }
      }
    }
    if (elegibles === 0) {
      return {
        dia,
        elegibles: 0,
        activos: 0,
        porcentaje: null,
        sinDatosSuficientes: true,
      };
    }
    return {
      dia,
      elegibles,
      activos,
      porcentaje: Number(((activos / elegibles) * 100).toFixed(1)),
      sinDatosSuficientes: false,
    };
  };

  const total = validos.length;
  const conVenta = conVentaSet.size;
  return {
    zona: ZONA_HORARIA,
    fechaCorte: hoyLocal,
    generadoEn: ahora.toISOString(),
    totalComerciantesValidos: total,
    cuentasPruebaExcluidas,
    activos7d: activos7dSet.size,
    activos30d: activos30dSet.size,
    primeraVenta: {
      conVenta,
      total,
      porcentaje: total === 0 ? 0 : Number(((conVenta / total) * 100).toFixed(1)),
    },
    retencionD7: calcularCohorte(7),
    retencionD30: calcularCohorte(30),
    canal: {
      estado: 'sin_atribuir',
      etiqueta: 'Sin atribuir',
      nota: 'Atribución por canal (web vs móvil) pendiente de columna de origen en Bloque C/D.',
    },
  };
};

export const obtenerMetricasPilotoAdmin = async (): Promise<MetricasPilotoAdmin> => {
  const ahoraMs = Date.now();
  if (usaCacheAdmin() && cachePilotoAdmin && cachePilotoAdmin.expiraEn > ahoraMs) {
    return cachePilotoAdmin.valor;
  }

  const comerciantes = await Usuario.findAll({
    where: { rol: 'MERCHANT' },
    attributes: ['id', 'esCuentaPrueba', 'creadoEn'],
    raw: true,
  });

  const idsValidos = comerciantes.filter((c) => !c.esCuentaPrueba).map((c) => c.id);
  if (idsValidos.length === 0) {
    const vacio = calcularMetricasPiloto(comerciantes, []);
    if (usaCacheAdmin()) {
      cachePilotoAdmin = { expiraEn: ahoraMs + TTL_CACHE_ADMIN_MS, valor: vacio };
    }
    return vacio;
  }

  const bd = obtenerBaseDatos();
  // R-08: DISTINCT en PostgreSQL para evitar transferir operaciones repetidas del mismo dia
  const [ventas, abonos, egresos] = await Promise.all([
    bd.query<{ usuarioId: string; fecha: string }>(
      `SELECT DISTINCT usuario_id AS "usuarioId", fecha::text AS fecha
       FROM ventas
       WHERE usuario_id IN (:idsValidos) AND estado <> 'anulada'`,
      { replacements: { idsValidos }, type: QueryTypes.SELECT },
    ),
    bd.query<{ usuarioId: string; fecha: string }>(
      `SELECT DISTINCT usuario_id AS "usuarioId", fecha::text AS fecha
       FROM abonos
       WHERE usuario_id IN (:idsValidos) AND estado = 'vigente' AND tipo = 'abono'`,
      { replacements: { idsValidos }, type: QueryTypes.SELECT },
    ),
    bd.query<{ usuarioId: string; fecha: string }>(
      `SELECT DISTINCT usuario_id AS "usuarioId", fecha::text AS fecha
       FROM egresos
       WHERE usuario_id IN (:idsValidos) AND estado = 'vigente'`,
      { replacements: { idsValidos }, type: QueryTypes.SELECT },
    ),
  ]);

  const operaciones: EntradaOperacionPiloto[] = [
    ...ventas.map((v) => ({ usuarioId: v.usuarioId, fecha: v.fecha, esVenta: true })),
    ...abonos.map((a) => ({ usuarioId: a.usuarioId, fecha: a.fecha, esVenta: false })),
    ...egresos.map((e) => ({ usuarioId: e.usuarioId, fecha: e.fecha, esVenta: false })),
  ];

  const resultado = calcularMetricasPiloto(comerciantes, operaciones);
  if (usaCacheAdmin()) {
    cachePilotoAdmin = { expiraEn: ahoraMs + TTL_CACHE_ADMIN_MS, valor: resultado };
  }
  return resultado;
};
