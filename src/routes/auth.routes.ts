import { Router } from 'express';

import { login } from '../controllers/auth.controller.js';
import { crearLimiteAuth, crearLimiteLogin } from '../middleware/rateLimit.middleware.js';

export const crearAuthRouter = (): Router => {
  const router = Router();
  router.use(crearLimiteAuth());
  router.post('/login', crearLimiteLogin(), login);
  return router;
};
