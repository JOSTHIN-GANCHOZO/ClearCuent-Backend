import { Op } from 'sequelize';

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
  fechaRegistro: string;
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
    where: { rol: 'MERCHANT' },
  });

  return {
    totalComerciantes,
    generadoEn: new Date().toISOString(),
  };
};

export const obtenerEstadisticasRegistrosAdmin = async (
  periodo: PeriodoEstadisticasAdmin,
): Promise<EstadisticasRegistrosAdmin> => {
  const hoyLocal = obtenerFechaLocal(new Date());
  const puntos = construirVentanas(periodo, hoyLocal);
  const desde = puntos[0]?.inicio ?? hoyLocal;
  const hasta = puntos[puntos.length - 1]?.fin ?? hoyLocal;

  const desdeUtc = new Date(`${desde}T00:00:00.000-05:00`);
  const hastaUtc = new Date(`${hasta}T23:59:59.999-05:00`);

  const registros = await Usuario.findAll({
    attributes: ['creadoEn'],
    where: {
      rol: 'MERCHANT',
      creadoEn: {
        [Op.between]: [desdeUtc, hastaUtc],
      },
    },
    raw: true,
  });

  const conteoPorDia = new Map<string, number>();
  for (const registro of registros) {
    const fechaDia = obtenerFechaLocal(new Date(registro.creadoEn));
    conteoPorDia.set(fechaDia, (conteoPorDia.get(fechaDia) ?? 0) + 1);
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

  return {
    periodo,
    zona: ZONA_HORARIA,
    desde,
    hasta,
    puntos,
  };
};

export const listarCuentasAdmin = async (
  pagina: number,
  limite: number,
): Promise<ListaCuentasAdmin> => {
  const offset = (pagina - 1) * limite;
  const { rows, count } = await Usuario.findAndCountAll({
    where: { rol: 'MERCHANT' },
    attributes: ['id', 'nombre', 'negocio', 'creadoEn'],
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
