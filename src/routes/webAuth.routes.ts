import { Router } from 'express';

import {
  actualizarCuentaWebControlador,
  cambiarContrasenaWebControlador,
  cerrarOtrasSesionesWebControlador,
  cerrarSesionIndividualWebControlador,
  cerrarSesionWebControlador,
  iniciarSesionWeb,
  iniciarSesionWebGoogle,
  obtenerCsrfWeb,
  obtenerCuentaWebControlador,
  obtenerSesionWeb,
  registrarCuentaWeb,
} from '../controllers/webAuth.controller.js';
import { crearLimiteAuth, crearLimiteLogin, crearLimiteRegistro } from '../middleware/rateLimit.middleware.js';

export const crearWebAuthRouter = (): Router => {
  const router = Router();
  router.use(crearLimiteAuth());
  router.get('/csrf', obtenerCsrfWeb);
  router.post('/login', crearLimiteLogin(), iniciarSesionWeb);
  router.post('/google', crearLimiteLogin(), iniciarSesionWebGoogle);
  router.post('/registro', crearLimiteRegistro(), registrarCuentaWeb);
  router.get('/sesion', obtenerSesionWeb);
  router.post('/logout', cerrarSesionWebControlador);
  router.get('/cuenta', obtenerCuentaWebControlador);
  router.patch('/cuenta', actualizarCuentaWebControlador);
  router.post('/contrasena', crearLimiteLogin(), cambiarContrasenaWebControlador);
  router.post('/cerrar-otras-sesiones', cerrarOtrasSesionesWebControlador);
  router.delete('/sesiones/:tipo/:id', cerrarSesionIndividualWebControlador);
  return router;
};
