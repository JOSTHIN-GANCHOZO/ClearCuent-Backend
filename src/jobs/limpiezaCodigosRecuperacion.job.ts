import cron from 'node-cron';

import { obtenerBaseDatos } from '../config/baseDatos.js';

// RF-03 CA4: terminales y vencidos se conservan 24 horas y luego se eliminan.
export const limpiarCodigosRecuperacion = async (): Promise<void> => {
  await obtenerBaseDatos().query(`
    DELETE FROM codigos_recuperacion
    WHERE GREATEST(
      expira_en,
      COALESCE(usado_en, '-infinity'::timestamptz),
      COALESCE(invalidado_en, '-infinity'::timestamptz),
      COALESCE(expira_comprobante_en, '-infinity'::timestamptz),
      COALESCE(comprobante_usado_en, '-infinity'::timestamptz)
    ) <= clock_timestamp() - INTERVAL '24 hours'
  `);
};

const ejecutarLimpieza = (): void => {
  void limpiarCodigosRecuperacion().catch(() => {
    // RF-03/RNF-04: solo diagnóstico técnico, sin datos personales ni códigos.
    console.error('No fue posible limpiar los códigos de recuperación');
  });
};

export const iniciarLimpiezaCodigosRecuperacion = (): void => {
  ejecutarLimpieza();
  cron.schedule('17 * * * *', ejecutarLimpieza);
};
