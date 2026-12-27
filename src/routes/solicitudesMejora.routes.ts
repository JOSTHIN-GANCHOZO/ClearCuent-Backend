import { Router } from 'express';

import { crearPropia, listarPropias } from '../controllers/solicitudesMejora.controller.js';
import { autenticarTokenOWebMerchant } from '../middleware/webAuth.middleware.js';

export const crearSolicitudesMejoraRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenOWebMerchant);
  router.route('/').get(listarPropias).post(crearPropia);
  return router;
};
