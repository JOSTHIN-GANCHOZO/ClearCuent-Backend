import { Router } from 'express';

import {
  actualizarCuentaWebControlador,
  cambiarContrasenaWebControlador,
  cerrarOtrasSesionesWebControlador,
  cerrarSesionIndividualWebControlador,
  cerrarSesionWebControlador,
  confirmar2faAdminControlador,
  iniciarSesionWeb,
  iniciarSesionWebGoogle,
  obtenerCsrfWeb,
  obtenerCuentaWebControlador,
  obtenerSesionWeb,
  preparar2faAdminControlador,
  reautenticarWebControlador,
  registrarCuentaWeb,
  verificar2faAdminControlador,
} from '../controllers/webAuth.controller.js';
import { crearLimiteAuth, crearLimiteLogin, crearLimiteRegistro } from '../middleware/rateLimit.middleware.js';

export const crearWebAuthRouter = (): Router => {
  const router = Router();
  router.use(crearLimiteAuth());
  router.get('/csrf', obtenerCsrfWeb);
  router.post('/login', crearLimiteLogin(), iniciarSesionWeb);
  router.post('/admin/2fa/preparar', crearLimiteLogin(), preparar2faAdminControlador);
  router.post('/admin/2fa/confirmar', crearLimiteLogin(), confirmar2faAdminControlador);
  router.post('/admin/2fa/verificar', crearLimiteLogin(), verificar2faAdminControlador);
  router.post('/google', crearLimiteLogin(), iniciarSesionWebGoogle);
  router.post('/registro', crearLimiteRegistro(), registrarCuentaWeb);
  router.get('/sesion', obtenerSesionWeb);
  router.post('/logout', cerrarSesionWebControlador);
  router.get('/cuenta', obtenerCuentaWebControlador);
  router.patch('/cuenta', actualizarCuentaWebControlador);
  router.post('/contrasena', crearLimiteLogin(), cambiarContrasenaWebControlador);
  router.post('/reautenticar', crearLimiteLogin(), reautenticarWebControlador);
  router.post('/cerrar-otras-sesiones', cerrarOtrasSesionesWebControlador);
  router.delete('/sesiones/:tipo/:id', cerrarSesionIndividualWebControlador);
  return router;
};
