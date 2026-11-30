import { Router } from 'express';

import { login, renovar, registro } from '../controllers/auth.controller.js';
import {
  crearLimiteAuth,
  crearLimiteLogin,
  crearLimiteRegistro,
} from '../middleware/rateLimit.middleware.js';

export const crearAuthRouter = (): Router => {
  const router = Router();
  router.use(crearLimiteAuth());
  // RF-01: registro público con límite específico de 5 solicitudes por hora y IP.
  router.post('/registro', crearLimiteRegistro(), registro);
  router.post('/login', crearLimiteLogin(), login);
  // RF-02 CA4: la ruta hereda el límite /auth de 30 solicitudes cada 15 minutos.
  router.post('/renovar', renovar);
  return router;
};
