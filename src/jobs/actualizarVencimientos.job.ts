import cron from 'node-cron';
import { Op } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { Usuario } from '../models/index.js';

let actualizacionEnCurso = false;

const fechaActualEnZona = (zonaHoraria: string): string => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zonaHoraria,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const valor = (tipo: Intl.DateTimeFormatPartTypes): string =>
    partes.find((parte) => parte.type === tipo)?.value ?? '';
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
};

// RF-24 CA2/CA3/CA6: el servidor recalcula vencimientos por zona horaria cada hora.
export const actualizarVencimientos = async (): Promise<void> => {
  // R-09: evita ejecuciones superpuestas y filtra en SQL comerciantes con creditos abiertos
  if (actualizacionEnCurso) return;
  actualizacionEnCurso = true;
  try {
    const bd = obtenerBaseDatos();
    const usuarios = await Usuario.findAll({
      attributes: ['id', 'zonaHoraria'],
      where: {
        rol: 'MERCHANT',
        [Op.and]: [
          bd.literal(
            `EXISTS (SELECT 1 FROM ventas v WHERE v.usuario_id = "Usuario".id AND v.modalidad = 'credito' AND v.estado IN ('pendiente', 'abonada', 'vencida'))`,
          ),
        ],
      },
    });

  for (const usuario of usuarios) {
    const hoy = fechaActualEnZona(usuario.zonaHoraria);
    await obtenerBaseDatos().transaction(async (transaction) => {
      // RF-12/RF-13 y RF-21 CA3: las cuotas heredan la anulación y conservan su historial.
      await obtenerBaseDatos().query(
        `UPDATE cuotas
         SET estado = 'vencida', actualizado_en = CURRENT_TIMESTAMP
         WHERE usuario_id = :usuarioId
           AND fecha_vencimiento < CAST(:hoy AS date)
           AND monto_pagado < monto
           AND estado <> 'vencida'
           AND EXISTS (
             SELECT 1 FROM ventas v
             WHERE v.id = cuotas.venta_id AND v.usuario_id = cuotas.usuario_id
               AND v.estado <> 'anulada'
           )`,
        { replacements: { usuarioId: usuario.id, hoy }, transaction },
      );
      await obtenerBaseDatos().query(
        `WITH estados AS (
           SELECT v.id, CASE
             WHEN NOT EXISTS (
               SELECT 1 FROM cuotas q
               WHERE q.venta_id = v.id AND q.usuario_id = v.usuario_id
                 AND q.monto_pagado < q.monto
             ) THEN 'pagada'
             WHEN EXISTS (
               SELECT 1 FROM cuotas q
               WHERE q.venta_id = v.id AND q.usuario_id = v.usuario_id
                 AND q.estado = 'vencida'
             ) THEN 'vencida'
             WHEN EXISTS (
               SELECT 1 FROM abonos a
               WHERE a.venta_id = v.id AND a.usuario_id = v.usuario_id
                 AND a.estado = 'vigente' AND a.monto > 0
             ) THEN 'abonada'
             ELSE 'pendiente'
           END AS estado_calculado
           FROM ventas v
           WHERE v.usuario_id = :usuarioId
             AND v.modalidad = 'credito'
             AND v.estado <> 'anulada'
         )
         UPDATE ventas AS v
         SET estado = estados.estado_calculado, actualizado_en = CURRENT_TIMESTAMP
         FROM estados
         WHERE v.id = estados.id AND v.estado <> estados.estado_calculado`,
        { replacements: { usuarioId: usuario.id }, transaction },
      );
    });
  }
  } finally {
    actualizacionEnCurso = false;
  }
};

const ejecutarActualizacion = (): void => {
  void actualizarVencimientos().catch(() => {
    // RF-24/RNF-04: diagnóstico técnico sin usuarios, importes ni datos comerciales.
    console.error('No fue posible actualizar los vencimientos');
  });
};

export const iniciarActualizacionVencimientos = (): void => {
  ejecutarActualizacion();
  cron.schedule('23 * * * *', ejecutarActualizacion);
};
