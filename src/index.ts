import { app } from './app.js';
import { obtenerBaseDatos } from './config/baseDatos.js';
import {
  obtenerConfiguracionAuth,
  obtenerSecretoVerificacionCorreo,
} from './config/entorno.js';

const puertoPredeterminado = 3000;
const puertoConfigurado = Number(process.env.PORT ?? puertoPredeterminado);
const puerto = Number.isInteger(puertoConfigurado) ? puertoConfigurado : puertoPredeterminado;

const iniciar = async (): Promise<void> => {
  obtenerConfiguracionAuth();
  // AM-48: el secreto de verificación se valida al arrancar y no puede reutilizar los JWT.
  obtenerSecretoVerificacionCorreo();
  await obtenerBaseDatos().authenticate();
  app.listen(puerto, () => {
    // D-03: mensaje técnico sin datos personales, importes ni secretos.
    console.info(`Servidor iniciado en el puerto ${puerto}`);
  });
};

void iniciar().catch(() => {
  console.error('No fue posible iniciar el servidor');
  process.exitCode = 1;
});
