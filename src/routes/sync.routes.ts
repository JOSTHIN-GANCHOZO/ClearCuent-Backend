import { json, Router, type ErrorRequestHandler } from 'express';

import { cambios, push } from '../controllers/sync.controller.js';
import {
  autenticarTokenAcceso,
  exigirRol,
  exigirSesionAccesoActiva,
} from '../middleware/auth.middleware.js';

export const crearSyncRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenAcceso, exigirRol('MERCHANT'), exigirSesionAccesoActiva);
  // RF-49, contrato v1 §2. Limitar el cuerpo después de autenticar y antes de procesar.
  router.post('/push', json({ limit: '5mb' }), push);
  const errorDeLote: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (error && typeof error === 'object' && 'type' in error) {
      if (error.type === 'entity.too.large') {
        res
          .status(413)
          .json({
            error: {
              codigo: 'cuerpo_demasiado_grande',
              mensaje: 'El lote supera 5 MB',
              detalles: [],
            },
          });
        return;
      }
      if (error.type === 'entity.parse.failed') {
        res
          .status(400)
          .json({ error: { codigo: 'lote_invalido', mensaje: 'JSON inválido', detalles: [] } });
        return;
      }
    }
    next(error);
  };
  router.use(errorDeLote);
  router.get('/cambios', cambios);
  return router;
};
