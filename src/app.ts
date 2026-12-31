import path from 'node:path';
import compression from 'compression';
import express from 'express';
import helmet from 'helmet';

import { esProduccion } from './config/entorno.js';
import { manejarErrores } from './middleware/error.middleware.js';
import { exigirHttps } from './middleware/https.middleware.js';
import { crearLimiteGlobal } from './middleware/rateLimit.middleware.js';
import { crearAdminRouter } from './routes/admin.routes.js';
import { crearAbonosRouter } from './routes/abonos.routes.js';
import { crearAuthRouter } from './routes/auth.routes.js';
import { crearClientesRouter } from './routes/clientes.routes.js';
import { crearControlOperacionesRouter } from './routes/controlOperaciones.routes.js';
import { crearConfigRecordatoriosRouter } from './routes/configRecordatorios.routes.js';
import { crearCuentasCobroRouter } from './routes/cuentasCobro.routes.js';
import { crearCuotasRouter } from './routes/cuotas.routes.js';
import { crearEgresosRouter } from './routes/egresos.routes.js';
import { crearProductosRouter } from './routes/productos.routes.js';
import { crearRecordatoriosRouter } from './routes/recordatorios.routes.js';
import { crearSolicitudesMejoraRouter } from './routes/solicitudesMejora.routes.js';
import { crearSyncRouter } from './routes/sync.routes.js';
import { crearWebAuthRouter } from './routes/webAuth.routes.js';
import { crearWebComercioRouter } from './routes/webComercio.routes.js';
import {
  obtenerDirectorioUploadsLocal,
  usaAlmacenamientoLocalDesarrollo,
} from './services/almacenamientoR2.service.js';

export const crearApp = (): express.Express => {
  const app = express();
  app.disable('x-powered-by');
  // D-11/Cloudflare Tunnel: detrás de proxy (producción o túnel local) se confía en 1 salto.
  if (esProduccion() || process.env.TRUST_PROXY !== '0') {
    app.set('trust proxy', 1);
  }
  const r2PublicUrl = process.env.R2_PUBLIC_URL?.trim();
  let r2Origin: string | null = null;
  if (r2PublicUrl) {
    try {
      r2Origin = new URL(r2PublicUrl).origin;
    } catch {
      r2Origin = null;
    }
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          imgSrc: ["'self'", 'data:', ...(r2Origin ? [r2Origin] : [])],
          connectSrc: ["'self'"],
        },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.use(exigirHttps);
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) => {
        if (req.headers['x-no-compression']) {
          return false;
        }
        // R-06: las imagenes y archivos binarios locales ya estan comprimidos
        if (req.path.startsWith('/api/v1/uploads')) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );
  app.use(crearLimiteGlobal());
  app.use('/api/v1/sync', crearSyncRouter());
  app.use('/api/v1/abonos', crearAbonosRouter());
  app.use('/api/v1/productos', crearProductosRouter());
  if (usaAlmacenamientoLocalDesarrollo()) {
    // FASE 1: solo imagenes de catalogo son estaticas; comprobantes requieren sesion
    app.use(
      '/api/v1/uploads/productos',
      express.static(path.join(obtenerDirectorioUploadsLocal(), 'productos')),
    );
  }
  app.use(express.json());
  app.use('/api/v1/auth', crearAuthRouter());
  app.use('/api/v1/web/auth', crearWebAuthRouter());
  app.use('/api/v1/web/comercio', crearWebComercioRouter());
  app.use('/api/v1/control', crearControlOperacionesRouter());
  app.use('/api/v1/admin', crearAdminRouter());
  app.use('/api/v1/clientes', crearClientesRouter());
  app.use('/api/v1/cuentas-cobro', crearCuentasCobroRouter());
  app.use('/api/v1/egresos', crearEgresosRouter());
  app.use('/api/v1/config-recordatorios', crearConfigRecordatoriosRouter());
  app.use('/api/v1/cuotas', crearCuotasRouter());
  app.use('/api/v1/recordatorios', crearRecordatoriosRouter());
  app.use('/api/v1/solicitudes', crearSolicitudesMejoraRouter());
  app.use(manejarErrores);
  return app;
};

export const app = crearApp();
