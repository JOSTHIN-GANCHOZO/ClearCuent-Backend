import { Router } from 'express';

import { cambios, push } from '../controllers/sync.controller.js';
import { autenticarTokenAcceso, exigirRol, exigirSesionAccesoActiva } from '../middleware/auth.middleware.js';

export const crearSyncRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.post('/push', push);
  router.get('/cambios', cambios);
  return router;
};
