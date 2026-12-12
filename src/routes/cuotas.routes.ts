import { Router } from 'express';

import { listarRecordatoriosCuota } from '../controllers/recordatorios.controller.js';
import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
} from '../middleware/auth.middleware.js';

export const crearCuotasRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.get('/:id/recordatorios', listarRecordatoriosCuota);
  return router;
};
