import { Router } from 'express';
import * as cuentas from '../controllers/cuentasCobro.controller.js';
import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
} from '../middleware/auth.middleware.js';
export const crearCuentasCobroRouter = () => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  router.route('/').get(cuentas.listar).post(cuentas.crear);
  router.route('/:id').patch(cuentas.editar).delete(cuentas.eliminar);
  return router;
};
