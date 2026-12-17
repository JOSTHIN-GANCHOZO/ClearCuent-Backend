import { Router } from 'express';

import { editarCliente } from '../controllers/clientes.controller.js';
import { autenticarTokenOWebMerchant } from '../middleware/webAuth.middleware.js';

export const crearClientesRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenOWebMerchant);
  router.patch('/:id', editarCliente);
  return router;
};
