import { Sequelize } from 'sequelize';

import { inicializarModelos } from '../models/index.js';
import { obtenerUrlBaseDatos } from './entorno.js';

let instancia: Sequelize | null = null;

export const obtenerBaseDatos = (): Sequelize => {
  if (instancia) {
    return instancia;
  }

  instancia = new Sequelize(obtenerUrlBaseDatos(), {
    dialect: 'postgres',
    logging: false,
  });
  inicializarModelos(instancia);
  return instancia;
};
