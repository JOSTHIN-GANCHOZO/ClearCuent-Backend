import { Router } from 'express';

import {
  listarAuditoriaAdmin,
  listarCuentas,
  obtenerAuditoriaAdmin,
  obtenerEstadisticasRegistros,
  obtenerMetricasPiloto,
  obtenerResumen,
} from '../controllers/admin.controller.js';
import {
  actualizarEstadoAdmin,
  listarAdmin,
} from '../controllers/solicitudesMejora.controller.js';
import { autenticarSesionWeb } from '../middleware/webAuth.middleware.js';

export const crearAdminRouter = (): Router => {
  const router = Router();

  router.use(autenticarSesionWeb('ADMIN'));

  router.get('/resumen', obtenerResumen);
  router.get('/piloto', obtenerMetricasPiloto);
  router.get('/estadisticas/registros', obtenerEstadisticasRegistros);
  router.get('/cuentas', listarCuentas);
  router.get('/solicitudes', listarAdmin);
  router.patch('/solicitudes/:id', actualizarEstadoAdmin);
  router.get('/auditoria', listarAuditoriaAdmin);
  router.get('/auditoria/:id', obtenerAuditoriaAdmin);

  return router;
};
