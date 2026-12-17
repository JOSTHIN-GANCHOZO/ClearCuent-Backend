import { Router } from 'express';

import {
  cerrarSesionWebControlador,
  iniciarSesionWeb,
  obtenerCsrfWeb,
  obtenerSesionWeb,
} from '../controllers/webAuth.controller.js';
import { crearLimiteAuth, crearLimiteLogin } from '../middleware/rateLimit.middleware.js';

export const crearWebAuthRouter = (): Router => {
  const router = Router();
  router.use(crearLimiteAuth());
  router.get('/csrf', obtenerCsrfWeb);
  router.post('/login', crearLimiteLogin(), iniciarSesionWeb);
  router.get('/sesion', obtenerSesionWeb);
  router.post('/logout', cerrarSesionWebControlador);
  return router;
};
