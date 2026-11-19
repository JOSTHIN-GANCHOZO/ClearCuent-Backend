import { app } from './app.js';

const puertoPredeterminado = 3000;
const puertoConfigurado = Number(process.env.PORT ?? puertoPredeterminado);
const puerto = Number.isInteger(puertoConfigurado) ? puertoConfigurado : puertoPredeterminado;

app.listen(puerto, () => {
  // D-03: mensaje técnico sin datos personales, importes ni secretos.
  console.info(`Servidor iniciado en el puerto ${puerto}`);
});
