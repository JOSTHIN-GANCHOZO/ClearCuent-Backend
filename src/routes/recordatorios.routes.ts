import { Router } from 'express';

import { registrarRecordatorio } from '../controllers/recordatorios.controller.js';
import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
} from '../middleware/auth.middleware.js';

export const crearRecordatoriosRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.post('/', registrarRecordatorio);
  return router;
};
