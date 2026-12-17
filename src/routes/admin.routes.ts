import { Router } from 'express';

import {
  listarCuentas,
  obtenerEstadisticasRegistros,
  obtenerResumen,
} from '../controllers/admin.controller.js';
import { autenticarSesionWeb } from '../middleware/webAuth.middleware.js';

export const crearAdminRouter = (): Router => {
  const router = Router();

  router.use(autenticarSesionWeb('ADMIN'));

  router.get('/resumen', obtenerResumen);
  router.get('/estadisticas/registros', obtenerEstadisticasRegistros);
  router.get('/cuentas', listarCuentas);

  return router;
};
