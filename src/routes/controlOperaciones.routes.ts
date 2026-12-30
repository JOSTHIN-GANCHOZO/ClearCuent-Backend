import { Router } from 'express';

import {
  cancelarControl,
  cerrarConciliacionControlador,
  compatibilidadMovil,
  confirmarMovil,
  confirmarWeb,
  devolverMovil,
  estadoControl,
  importarConciliacion,
  importarConciliacionMovil,
  obtenerConciliacion,
  reabrirConciliacionControlador,
  recuperarWeb,
  resolverConciliacion,
  responderMovil,
  solicitarWeb,
} from '../controllers/controlOperaciones.controller.js';
import { autenticarTokenOWebMerchant } from '../middleware/webAuth.middleware.js';

// C-01: control exclusivo de operaciones financieras entre móvil y portal web.
export const crearControlOperacionesRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenOWebMerchant);

  router.get('/estado', estadoControl);
  router.post('/solicitar-web', solicitarWeb);
  router.post('/responder-movil', responderMovil);
  router.post('/confirmar-web', confirmarWeb);
  router.post('/cancelar', cancelarControl);
  router.post('/devolver-movil', devolverMovil);
  router.post('/confirmar-movil', confirmarMovil);
  router.post('/recuperar-web', recuperarWeb);
  router.post('/compatibilidad-movil', compatibilidadMovil);
  router.get('/conciliacion', obtenerConciliacion);
  router.post('/conciliacion/importar', importarConciliacion);
  router.post('/conciliacion/importar-movil', importarConciliacionMovil);
  router.post('/conciliacion/movimientos/:id/resolver', resolverConciliacion);
  router.post('/conciliacion/cerrar', cerrarConciliacionControlador);
  router.post('/conciliacion/reabrir', reabrirConciliacionControlador);

  return router;
};
