import { Router } from 'express';

import { editarCliente } from '../controllers/clientes.controller.js';
import { autenticarTokenAcceso, exigirRol, exigirSesionAccesoActiva } from '../middleware/auth.middleware.js';

export const crearClientesRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.patch('/:id', editarCliente);
  return router;
};
