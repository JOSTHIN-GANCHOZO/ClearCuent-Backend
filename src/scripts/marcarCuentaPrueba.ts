// Script CLI restringido (T-03): marca o desmarca cuentas internas de prueba fuera del registro público.
// Uso: npx tsx --env-file=.env src/scripts/marcarCuentaPrueba.ts --correo=test@ejemplo.com --prueba=true
import { obtenerBaseDatos } from '../config/baseDatos.js';
import { Usuario } from '../models/index.js';

const args = process.argv.slice(2);
const leerArg = (clave: string): string | undefined => {
  const prefijo = `--${clave}=`;
  return args.find((a) => a.startsWith(prefijo))?.slice(prefijo.length);
};

const correo = leerArg('correo')?.trim().toLowerCase();
const pruebaArg = leerArg('prueba');

if (!correo || (pruebaArg !== 'true' && pruebaArg !== 'false')) {
  console.error('Uso: --correo=<email> --prueba=<true|false>');
  process.exit(1);
}

const ejecutar = async () => {
  const db = obtenerBaseDatos();
  await db.authenticate();
  try {
    const usuario = await Usuario.findOne({ where: { correo } });
    if (!usuario) {
      console.error('Usuario no encontrado.');
      process.exitCode = 1;
      return;
    }
    if (usuario.rol !== 'MERCHANT') {
      console.error('Solo se pueden marcar cuentas MERCHANT.');
      process.exitCode = 1;
      return;
    }
    await usuario.update({ esCuentaPrueba: pruebaArg === 'true' });
    console.log(`Cuenta ${usuario.id} actualizada: es_cuenta_prueba=${pruebaArg}`);
  } finally {
    await db.close();
  }
};

void ejecutar();
