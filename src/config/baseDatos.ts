import { Options, Sequelize } from 'sequelize';

import { inicializarModelos } from '../models/index.js';
import { obtenerUrlBaseDatos } from './entorno.js';

let instancia: Sequelize | null = null;

const leerEnteroEntorno = (nombre: string, defecto: number, minimo: number): number => {
  const crudo = process.env[nombre];
  if (!crudo) {
    return defecto;
  }
  const parsed = Number(crudo);
  if (!Number.isFinite(parsed) || parsed < minimo) {
    return defecto;
  }
  return Math.floor(parsed);
};

// R-01: elimina literales de texto y numeros largos antes de registrar consultas lentas
export const sanitizarSqlParaLog = (sql: string): string =>
  sql
    .replace(/^Executing \([^)]+\):\s*/i, '')
    .replace(/'(?:''|[^'])*'/g, '?')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);

export const construirOpcionesSequelize = (): Options => {
  const poolMax = leerEnteroEntorno('DB_POOL_MAX', 15, 5);
  const poolMin = Math.min(poolMax, leerEnteroEntorno('DB_POOL_MIN', 2, 0));
  const acquireMs = leerEnteroEntorno('DB_POOL_ACQUIRE_MS', 30_000, 1_000);
  const idleMs = leerEnteroEntorno('DB_POOL_IDLE_MS', 10_000, 1_000);
  const statementTimeoutMs = leerEnteroEntorno('DB_STATEMENT_TIMEOUT_MS', 15_000, 0);
  const slowQueryMs = leerEnteroEntorno('DB_SLOW_QUERY_MS', 300, 50);

  return {
    dialect: 'postgres',
    pool: {
      max: poolMax,
      min: poolMin,
      acquire: acquireMs,
      idle: idleMs,
    },
    ...(statementTimeoutMs > 0
      ? {
          dialectOptions: {
            statement_timeout: statementTimeoutMs,
          },
        }
      : {}),
    benchmark: true,
    logging: (sql: string, timingMs?: number) => {
      if (typeof timingMs === 'number' && timingMs >= slowQueryMs) {
        console.warn(`[db:slow] ${Math.round(timingMs)}ms ${sanitizarSqlParaLog(sql)}`);
      }
    },
  };
};

export const obtenerBaseDatos = (): Sequelize => {
  if (instancia) {
    return instancia;
  }

  instancia = new Sequelize(obtenerUrlBaseDatos(), construirOpcionesSequelize());
  inicializarModelos(instancia);
  return instancia;
};
