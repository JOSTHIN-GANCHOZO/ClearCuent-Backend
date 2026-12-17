import { Router } from 'express';
import * as cuentas from '../controllers/cuentasCobro.controller.js';
import { autenticarTokenOWebMerchant } from '../middleware/webAuth.middleware.js';
export const crearCuentasCobroRouter = () => {
  const router = Router();
  router.use(autenticarTokenOWebMerchant);
  router.route('/').get(cuentas.listar).post(cuentas.crear);
  router.route('/:id').patch(cuentas.editar).delete(cuentas.eliminar);
  return router;
};
