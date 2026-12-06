import type { Sequelize } from 'sequelize';

import { inicializarCodigoRecuperacion } from './codigoRecuperacion.model.js';
import { inicializarCliente } from './cliente.model.js';
import { inicializarCuentaCobro } from './cuentaCobro.model.js';
import { inicializarDispositivo } from './dispositivo.model.js';
import { inicializarIntentoAutenticacion } from './intentoAutenticacion.model.js';
import { inicializarOperacionSync } from './operacionSync.model.js';
import { inicializarAbono } from './abono.model.js';
import { inicializarAbonoCuota } from './abonoCuota.model.js';
import { inicializarCuota } from './cuota.model.js';
import { inicializarVenta } from './venta.model.js';
import { inicializarVentaItem } from './ventaItem.model.js';
import { inicializarSesion } from './sesion.model.js';
import { inicializarUsuario } from './usuario.model.js';
import { inicializarVerificacionCorreo } from './verificacionCorreo.model.js';

export const inicializarModelos = (sequelize: Sequelize): void => {
  inicializarUsuario(sequelize);
  inicializarIntentoAutenticacion(sequelize);
  inicializarDispositivo(sequelize);
  inicializarSesion(sequelize);
  inicializarCodigoRecuperacion(sequelize);
  inicializarCuentaCobro(sequelize);
  inicializarVerificacionCorreo(sequelize);
  inicializarCliente(sequelize);
  inicializarOperacionSync(sequelize);
  inicializarVenta(sequelize);
  inicializarVentaItem(sequelize);
  inicializarCuota(sequelize);
  inicializarAbono(sequelize);
  inicializarAbonoCuota(sequelize);
};

export { CodigoRecuperacion } from './codigoRecuperacion.model.js';
export { Cliente } from './cliente.model.js';
export { CuentaCobro } from './cuentaCobro.model.js';
export { Dispositivo } from './dispositivo.model.js';
export { IntentoAutenticacion } from './intentoAutenticacion.model.js';
export { OperacionSync } from './operacionSync.model.js';
export { Abono } from './abono.model.js';
export { AbonoCuota } from './abonoCuota.model.js';
export { Cuota } from './cuota.model.js';
export { Venta } from './venta.model.js';
export { VentaItem } from './ventaItem.model.js';
export { Sesion } from './sesion.model.js';
export { Usuario } from './usuario.model.js';
export { VerificacionCorreo } from './verificacionCorreo.model.js';
