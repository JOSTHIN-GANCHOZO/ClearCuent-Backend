import { Router } from 'express';

import { editarEgreso } from '../controllers/egresos.controller.js';
import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
} from '../middleware/auth.middleware.js';

// RF-30: edición online de egresos protegida para MERCHANT.
export const crearEgresosRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.patch('/:id', editarEgreso);
  return router;
};
