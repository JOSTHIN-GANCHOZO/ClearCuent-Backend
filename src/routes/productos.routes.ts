import express, { Router } from 'express';

import {
  crear,
  editar,
  eliminar,
  importar,
  listar,
  quitarImagen,
  subirImagen,
} from '../controllers/productos.controller.js';
import { autenticarTokenOWebMerchant } from '../middleware/webAuth.middleware.js';

// RF-36 a RF-38: gestión de catálogo del comerciante (con imagen referencial en Cloudflare R2).
export const crearProductosRouter = (): Router => {
  const router = Router();
  router.use(autenticarTokenOWebMerchant);
  router.get('/', listar);
  router.post('/', express.json(), crear);
  router.post('/importar', express.json({ limit: '1mb' }), importar);
  router.patch('/:id', express.json(), editar);
  router.delete('/:id', eliminar);
  router.put('/:id/imagen', express.json({ limit: '4mb' }), subirImagen);
  router.delete('/:id/imagen', quitarImagen);
  return router;
};
