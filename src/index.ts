import { app } from './app.js';
import { obtenerBaseDatos } from './config/baseDatos.js';
import {
  obtenerConfiguracionAuth,
  obtenerSecretoRecuperacion,
  obtenerSecretoVerificacionCorreo,
} from './config/entorno.js';
import { iniciarLimpiezaCodigosRecuperacion } from './jobs/limpiezaCodigosRecuperacion.job.js';
import { iniciarActualizacionVencimientos } from './jobs/actualizarVencimientos.job.js';
import { iniciarRecordatoriosPush } from './jobs/recordatoriosPush.job.js';

const puertoPredeterminado = 3000;
const puertoConfigurado = Number(process.env.PORT ?? puertoPredeterminado);
const puerto = Number.isInteger(puertoConfigurado) ? puertoConfigurado : puertoPredeterminado;

const iniciar = async (): Promise<void> => {
  obtenerConfiguracionAuth();
  // AM-48: el secreto de verificación se valida al arrancar y no puede reutilizar los JWT.
  obtenerSecretoVerificacionCorreo();
  // RF-03: recuperación no reutiliza secretos de JWT ni verificación de registro.
  obtenerSecretoRecuperacion();
  await obtenerBaseDatos().authenticate();
  iniciarLimpiezaCodigosRecuperacion();
  iniciarActualizacionVencimientos();
  iniciarRecordatoriosPush();
  app.listen(puerto, () => {
    // D-03: mensaje técnico sin datos personales, importes ni secretos.
    console.info(`Servidor iniciado en el puerto ${puerto}`);
  });
};

void iniciar().catch(() => {
  console.error('No fue posible iniciar el servidor');
  process.exitCode = 1;
});
