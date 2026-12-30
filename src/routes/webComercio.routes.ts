import { Router } from 'express';

import {
  anularAbonoComercio,
  crearClienteComercio,
  crearEgresoComercio,
  listarClientesComercio,
  listarEgresosComercio,
  listarVentasComercio,
  obtenerDetalleClienteComercio,
  obtenerDetalleVentaComercio,
  obtenerResumenComercio,
} from '../controllers/webComercio.controller.js';
import { autenticarSesionWeb } from '../middleware/webAuth.middleware.js';

export const crearWebComercioRouter = (): Router => {
  const router = Router();

  // RNF-17: exclusivo para sesión web MERCHANT (cookie HttpOnly + CSRF en mutaciones).
  router.use(autenticarSesionWeb('MERCHANT'));

  router.get('/resumen', obtenerResumenComercio);
  router.get('/clientes', listarClientesComercio);
  router.get('/clientes/:id', obtenerDetalleClienteComercio);
  router.post('/clientes', crearClienteComercio);
  router.get('/ventas', listarVentasComercio);
  router.get('/ventas/:id', obtenerDetalleVentaComercio);
  router.post('/abonos/:id/anular', anularAbonoComercio);
  router.get('/egresos', listarEgresosComercio);
  router.post('/egresos', crearEgresoComercio);

  return router;
};
