import { randomUUID } from 'node:crypto';
import readline from 'node:readline';

import argon2 from 'argon2';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { inicializarModelos, SesionWeb, Usuario } from '../models/index.js';

const ARGON2_OPCIONES = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

type OperacionAdmin = 'provisionar' | 'rotar-clave' | 'revocar' | 'reactivar';

const leerLinea = (pregunta: string): Promise<string> =>
  new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(pregunta, (respuesta) => {
      rl.close();
      resolver(respuesta.trim());
    });
  });

const leerOculto = (pregunta: string): Promise<string> =>
  new Promise((resolver) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    if (!stdin.isTTY) {
      void leerLinea(pregunta).then(resolver);
      return;
    }
    stdout.write(pregunta);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let valor = '';
    const alDato = (ch: string) => {
      if (ch === '\r' || ch === '\n') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', alDato);
        stdout.write('\n');
        resolver(valor);
      } else if (ch === '\u0003') {
        stdin.setRawMode(false);
        process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        valor = valor.slice(0, -1);
      } else {
        valor += ch;
      }
    };
    stdin.on('data', alDato);
  });

const solicitarContrasenaNueva = async (): Promise<string> => {
  const clave1 = await leerOculto('Nueva contraseña (mín. 8 caracteres): ');
  const clave2 = await leerOculto('Confirma la contraseña: ');
  if (clave1.length < 8 || clave1 !== clave2) {
    throw new Error('contrasena_invalida_o_no_coincide');
  }
  return clave1;
};

const ejecutar = async (): Promise<void> => {
  const operacion = process.argv[2] as OperacionAdmin | undefined;
  if (!operacion || !['provisionar', 'rotar-clave', 'revocar', 'reactivar'].includes(operacion)) {
    throw new Error('operacion_invalida');
  }

  const db = obtenerBaseDatos();
  inicializarModelos(db);
  await db.authenticate();

  if (process.env.NODE_ENV === 'production') {
    const confirmacion = await leerLinea('Entorno PRODUCCIÓN detectado. Escribe CONFIRMAR: ');
    if (confirmacion !== 'CONFIRMAR') throw new Error('confirmacion_abortada');
  }

  const ahora = new Date();
  let usuarioIdResultado = '';

  if (operacion === 'provisionar') {
    const existente = await Usuario.findOne({ where: { rol: 'ADMIN' } });
    if (existente) throw new Error('admin_ya_existe');
    const nombre = await leerLinea('Nombre del administrador: ');
    const correo = (await leerLinea('Correo del administrador: ')).toLowerCase();
    if (!nombre || !correo.includes('@')) throw new Error('datos_invalidos');
    const clave = await solicitarContrasenaNueva();
    const hashContrasena = await argon2.hash(clave, ARGON2_OPCIONES);
    usuarioIdResultado = randomUUID();

    await db.transaction(async (transaction) => {
      await Usuario.create(
        {
          id: usuarioIdResultado,
          nombre,
          negocio: 'ClearCuent Admin',
          correo,
          hashContrasena,
          rol: 'ADMIN',
          accesoAdminRevocadoEn: null,
          zonaHoraria: 'America/Guayaquil',
          politicaAceptadaEn: ahora,
          terminosAceptadosEn: ahora,
          mayoriaEdadDeclaradaEn: ahora,
          creadoEn: ahora,
          actualizadoEn: ahora,
        },
        { transaction },
      );
    });
  } else {
    const admin = await Usuario.findOne({ where: { rol: 'ADMIN' } });
    if (!admin) throw new Error('admin_no_encontrado');
    usuarioIdResultado = admin.id;

    if (operacion === 'rotar-clave') {
      const clave = await solicitarContrasenaNueva();
      const hashContrasena = await argon2.hash(clave, ARGON2_OPCIONES);
      await db.transaction(async (transaction) => {
        admin.hashContrasena = hashContrasena;
        admin.actualizadoEn = ahora;
        await admin.save({ transaction });
        await SesionWeb.update(
          { revocadoEn: ahora, motivoRevocacion: 'rotacion_clave' },
          { where: { usuarioId: admin.id, revocadoEn: null }, transaction },
        );
      });
    } else if (operacion === 'revocar') {
      const conf = await leerLinea('¿Revocar acceso administrativo? Escribe REVOCAR: ');
      if (conf !== 'REVOCAR') throw new Error('confirmacion_abortada');
      await db.transaction(async (transaction) => {
        admin.accesoAdminRevocadoEn = ahora;
        admin.actualizadoEn = ahora;
        await admin.save({ transaction });
        await SesionWeb.update(
          { revocadoEn: ahora, motivoRevocacion: 'acceso_revocado' },
          { where: { usuarioId: admin.id, revocadoEn: null }, transaction },
        );
      });
    } else if (operacion === 'reactivar') {
      const clave = await solicitarContrasenaNueva();
      const hashContrasena = await argon2.hash(clave, ARGON2_OPCIONES);
      await db.transaction(async (transaction) => {
        admin.accesoAdminRevocadoEn = null;
        admin.hashContrasena = hashContrasena;
        admin.actualizadoEn = ahora;
        await admin.save({ transaction });
        await SesionWeb.update(
          { revocadoEn: ahora, motivoRevocacion: 'reactivacion' },
          { where: { usuarioId: admin.id, revocadoEn: null }, transaction },
        );
      });
    }
  }

  // D-03 / adminweb-g2 §3.1: salida técnica sin correo, contraseña, hash ni tokens.
  console.info(
    JSON.stringify({
      operacion,
      resultado: 'ok',
      fechaUtc: ahora.toISOString(),
      usuarioId: usuarioIdResultado,
    }),
  );
  await db.close();
};

ejecutar().catch((err: unknown) => {
  const codigo = err instanceof Error ? err.message : 'error_cli_admin';
  console.error(JSON.stringify({ resultado: 'error', codigo }));
  process.exit(1);
});
