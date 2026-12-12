import express from 'express';
import helmet from 'helmet';

import { esProduccion } from './config/entorno.js';
import { manejarErrores } from './middleware/error.middleware.js';
import { exigirHttps } from './middleware/https.middleware.js';
import { crearLimiteGlobal } from './middleware/rateLimit.middleware.js';
import { crearAuthRouter } from './routes/auth.routes.js';
import { crearClientesRouter } from './routes/clientes.routes.js';
import { crearConfigRecordatoriosRouter } from './routes/configRecordatorios.routes.js';
import { crearCuentasCobroRouter } from './routes/cuentasCobro.routes.js';
import { crearCuotasRouter } from './routes/cuotas.routes.js';
import { crearEgresosRouter } from './routes/egresos.routes.js';
import { crearRecordatoriosRouter } from './routes/recordatorios.routes.js';
import { crearSyncRouter } from './routes/sync.routes.js';

export const crearApp = (): express.Express => {
  const app = express();
  app.disable('x-powered-by');
  // D-11/Cloudflare Tunnel: detrás de proxy (producción o túnel local) se confía en 1 salto.
  if (esProduccion() || process.env.TRUST_PROXY !== '0') {
    app.set('trust proxy', 1);
  }
  app.use(helmet());
  app.use(exigirHttps);
  app.use(crearLimiteGlobal());
  app.use('/api/v1/sync', crearSyncRouter());
  app.use(express.json());
  app.use('/api/v1/auth', crearAuthRouter());
  app.use('/api/v1/clientes', crearClientesRouter());
  app.use('/api/v1/cuentas-cobro', crearCuentasCobroRouter());
  app.use('/api/v1/egresos', crearEgresosRouter());
  app.use('/api/v1/config-recordatorios', crearConfigRecordatoriosRouter());
  app.use('/api/v1/cuotas', crearCuotasRouter());
  app.use('/api/v1/recordatorios', crearRecordatoriosRouter());
  app.use(manejarErrores);
  return app;
};

export const app = crearApp();
