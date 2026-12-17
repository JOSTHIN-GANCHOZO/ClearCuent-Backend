import { Router } from 'express';

import {
  actualizarConfiguracion,
  obtenerConfiguracion,
} from '../controllers/configRecordatorios.controller.js';
import { autenticarTokenOWebMerchant } from '../middleware/webAuth.middleware.js';

// RF-40: configuración de recordatorios online para MERCHANT.
export const crearConfigRecordatoriosRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenOWebMerchant);
  router.route('/').get(obtenerConfiguracion).put(actualizarConfiguracion);
  return router;
};
