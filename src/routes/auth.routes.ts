import { Router } from 'express';

import { login, renovar } from '../controllers/auth.controller.js';
import { crearLimiteAuth, crearLimiteLogin } from '../middleware/rateLimit.middleware.js';

export const crearAuthRouter = (): Router => {
  const router = Router();
  router.use(crearLimiteAuth());
  router.post('/login', crearLimiteLogin(), login);
  // RF-02 CA4: la ruta hereda el límite /auth de 30 solicitudes cada 15 minutos.
  router.post('/renovar', renovar);
  return router;
};
