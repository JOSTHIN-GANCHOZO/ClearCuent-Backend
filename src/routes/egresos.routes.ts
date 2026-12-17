import { Router } from 'express';

import { editarEgreso } from '../controllers/egresos.controller.js';
import { autenticarTokenOWebMerchant } from '../middleware/webAuth.middleware.js';

// RF-30: edición online de egresos protegida para MERCHANT.
export const crearEgresosRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenOWebMerchant);
  router.patch('/:id', editarEgreso);
  return router;
};
