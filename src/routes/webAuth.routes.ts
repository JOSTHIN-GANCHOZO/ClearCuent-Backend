import { Router } from 'express';

import {
  actualizarCuentaWebControlador,
  cambiarContrasenaWebControlador,
  cerrarOtrasSesionesWebControlador,
  cerrarSesionWebControlador,
  iniciarSesionWeb,
  obtenerCsrfWeb,
  obtenerCuentaWebControlador,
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
  router.get('/cuenta', obtenerCuentaWebControlador);
  router.patch('/cuenta', actualizarCuentaWebControlador);
  router.post('/contrasena', crearLimiteLogin(), cambiarContrasenaWebControlador);
  router.post('/cerrar-otras-sesiones', cerrarOtrasSesionesWebControlador);
  return router;
};
