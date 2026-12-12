import { Router } from 'express';

import {
  actualizarConfiguracion,
  obtenerConfiguracion,
} from '../controllers/configRecordatorios.controller.js';
import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
} from '../middleware/auth.middleware.js';

// RF-40: configuración de recordatorios online para MERCHANT.
export const crearConfigRecordatoriosRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.route('/').get(obtenerConfiguracion).put(actualizarConfiguracion);
  return router;
};
