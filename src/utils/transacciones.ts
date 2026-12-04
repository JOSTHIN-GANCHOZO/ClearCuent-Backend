import { QueryTypes, type Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';

// RF-01/RF-02: el mismo bloqueo serializa registro, verificación y autenticación por correo.
export const bloquearCorreo = async (correo: string, transaction: Transaction): Promise<void> => {
  await obtenerBaseDatos().query('SELECT pg_advisory_xact_lock(hashtextextended(:correo, 0))', {
    replacements: { correo },
    transaction,
  });
};

// Contrato Incremento A: las marcas usan el reloj de PostgreSQL, no el reloj del proceso.
export const obtenerAhoraSerializado = async (transaction: Transaction): Promise<Date> => {
  const [resultado] = await obtenerBaseDatos().query<{ ahora: Date }>(
    'SELECT clock_timestamp() AS ahora',
    { type: QueryTypes.SELECT, transaction },
  );
  if (!resultado) {
    throw new Error('No fue posible obtener la hora de la base de datos');
  }
  return resultado.ahora;
};
