export type FrecuenciaCuota = 'semanal' | 'quincenal' | 'mensual';

export interface EntradaCronogramaCuotas {
  montoTotal: number;
  pagoInicial?: number;
  numeroCuotas: number;
  frecuencia: FrecuenciaCuota;
  fechaPrimeraCuota: string;
}

export interface CuotaCronograma {
  numero: number;
  fecha: string;
  monto: number;
}

const descomponerFecha = (fecha: string): { anio: number; mes: number; dia: number } | null => {
  const coincidencia = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!coincidencia) return null;

  const anio = Number(coincidencia[1]);
  const mes = Number(coincidencia[2]);
  const dia = Number(coincidencia[3]);
  const fechaUtc = new Date(0);
  fechaUtc.setUTCFullYear(anio, mes - 1, dia);
  fechaUtc.setUTCHours(0, 0, 0, 0);
  const esValida =
    anio >= 1 &&
    fechaUtc.getUTCFullYear() === anio &&
    fechaUtc.getUTCMonth() === mes - 1 &&
    fechaUtc.getUTCDate() === dia;
  return esValida ? { anio, mes, dia } : null;
};

// RN 5.2.7: una fecha de negocio debe existir realmente en el calendario.
export const esFechaNegocioValida = (fecha: string): boolean => descomponerFecha(fecha) !== null;

const validarFecha = (fecha: string): { anio: number; mes: number; dia: number } => {
  const partes = descomponerFecha(fecha);
  if (!partes) throw new RangeError('La fecha no es valida o no tiene formato YYYY-MM-DD');
  return partes;
};

const formatearFecha = (fecha: Date): string => {
  const anio = String(fecha.getUTCFullYear()).padStart(4, '0');
  const mes = String(fecha.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getUTCDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
};

const obtenerFechaCuota = (
  inicio: { anio: number; mes: number; dia: number },
  indice: number,
  frecuencia: FrecuenciaCuota,
): string => {
  if (frecuencia === 'mensual') {
    const mesAbsoluto = inicio.anio * 12 + (inicio.mes - 1) + indice;
    const anio = Math.floor(mesAbsoluto / 12);
    if (anio > 9999) {
      throw new RangeError('La fecha calculada excede el rango YYYY-MM-DD');
    }
    const mes = (mesAbsoluto % 12) + 1;
    const finMes = new Date(0);
    finMes.setUTCFullYear(anio, mes, 0);
    const ultimoDia = finMes.getUTCDate();
    const dia = Math.min(inicio.dia, ultimoDia);
    return `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  }

  const dias = frecuencia === 'semanal' ? 7 : 15;
  const fecha = new Date(0);
  fecha.setUTCFullYear(inicio.anio, inicio.mes - 1, inicio.dia + indice * dias);
  if (fecha.getUTCFullYear() > 9999) {
    throw new RangeError('La fecha calculada excede el rango YYYY-MM-DD');
  }
  return formatearFecha(fecha);
};

// RF-18 CA1-CA5; RN 5.2.2-5.2.5: cálculo puro, importes en centavos y fechas de negocio.
export const calcularCronogramaCuotas = ({
  montoTotal,
  pagoInicial = 0,
  numeroCuotas,
  frecuencia,
  fechaPrimeraCuota,
}: EntradaCronogramaCuotas): CuotaCronograma[] => {
  if (!Number.isSafeInteger(montoTotal) || montoTotal <= 0) {
    throw new RangeError('El monto total debe ser un entero positivo en centavos');
  }
  if (!Number.isSafeInteger(pagoInicial) || pagoInicial < 0 || pagoInicial >= montoTotal) {
    throw new RangeError('El pago inicial debe ser un entero no negativo menor al monto total');
  }
  if (!Number.isInteger(numeroCuotas) || numeroCuotas < 1 || numeroCuotas > 12) {
    throw new RangeError('El numero de cuotas debe estar entre 1 y 12');
  }
  if (!['semanal', 'quincenal', 'mensual'].includes(frecuencia)) {
    throw new RangeError('La frecuencia no es valida');
  }

  const inicio = validarFecha(fechaPrimeraCuota);
  const aFinanciar = montoTotal - pagoInicial;
  // RF-18 CA1; RN 5.2.2 y 5.2.5: cada cuota debe ser positiva en centavos.
  if (aFinanciar < numeroCuotas) {
    throw new RangeError('El monto a financiar debe cubrir al menos un centavo por cuota');
  }
  const base = Math.floor(aFinanciar / numeroCuotas);
  const ultima = aFinanciar - base * (numeroCuotas - 1);

  return Array.from({ length: numeroCuotas }, (_, indice) => ({
    numero: indice + 1,
    fecha: obtenerFechaCuota(inicio, indice, frecuencia),
    monto: indice === numeroCuotas - 1 ? ultima : base,
  }));
};
