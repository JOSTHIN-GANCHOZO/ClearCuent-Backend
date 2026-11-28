import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import argon2 from 'argon2';
import { QueryTypes, type Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { Dispositivo, IntentoAutenticacion, Sesion, Usuario } from '../models/index.js';
import type { LoginEntrada } from '../schemas/auth.schema.js';
import { crearTokenAcceso, crearTokens, verificarTokenRenovacion } from './tokens.service.js';

const MAXIMO_INTENTOS = 5;
const BLOQUEO_MILISEGUNDOS = 15 * 60 * 1000;

// RF-02 CA2/RN 5.5.3: verificación real para correos ausentes sin almacenar una clave real.
const HASH_FICTICIO =
  '$argon2id$v=19$m=19456,t=2,p=1$9X34RAhsgAukd2d3Gy+t5w$0jHx/WueujJ1m6PxSlR9eA51q8BARDKWTXW9Nc7xD1M';

export type CodigoErrorAuth =
  | 'credenciales_invalidas'
  | 'acceso_bloqueado'
  | 'otra_sesion_activa'
  | 'datos_invalidos'
  | 'token_invalido'
  | 'token_vencido'
  | 'sesion_revocada';

export class ErrorAuth extends Error {
  constructor(
    public readonly codigo: CodigoErrorAuth,
    public readonly reintentarEnSegundos?: number,
  ) {
    super(codigo);
  }
}

interface LoginResultado {
  usuario: {
    id: string;
    nombre: string;
    negocio: string;
    correo: string;
    rol: 'MERCHANT';
    zonaHoraria: string;
  };
  sesion: {
    tokenAcceso: string;
    tokenRenovacion: string;
    accesoExpiraEn: string;
    renovacionExpiraEn: string;
    dispositivoId: string;
  };
}

interface RenovacionResultado {
  tokenAcceso: string;
  accesoExpiraEn: string;
}

type ResultadoTransaccion =
  | { tipo: 'exito'; datos: LoginResultado }
  | { tipo: 'error'; codigo: CodigoErrorAuth; reintentarEnSegundos?: number };

const bloquearCorreo = async (correo: string, transaction: Transaction): Promise<void> => {
  await obtenerBaseDatos().query('SELECT pg_advisory_xact_lock(hashtextextended(:correo, 0))', {
    replacements: { correo },
    transaction,
  });
};

const obtenerAhoraSerializado = async (transaction: Transaction): Promise<Date> => {
  const [resultado] = await obtenerBaseDatos().query<{ ahora: Date }>(
    'SELECT clock_timestamp() AS ahora',
    { type: QueryTypes.SELECT, transaction },
  );
  if (!resultado) {
    throw new Error('No fue posible obtener la hora de la base de datos');
  }
  return resultado.ahora;
};

const registrarFallo = async (
  correo: string,
  intento: IntentoAutenticacion | null,
  ahora: Date,
  transaction: Transaction,
): Promise<ResultadoTransaccion> => {
  const cantidad = Math.min((intento?.intentosFallidos ?? 0) + 1, MAXIMO_INTENTOS);
  const bloqueadoHasta =
    cantidad === MAXIMO_INTENTOS ? new Date(ahora.getTime() + BLOQUEO_MILISEGUNDOS) : null;

  if (intento) {
    await intento.update(
      { intentosFallidos: cantidad, bloqueadoHasta, ultimoIntentoEn: ahora },
      { transaction },
    );
  } else {
    await IntentoAutenticacion.create(
      {
        id: randomUUID(),
        correo,
        intentosFallidos: cantidad,
        bloqueadoHasta,
        ultimoIntentoEn: ahora,
      },
      { transaction },
    );
  }

  if (bloqueadoHasta) {
    return {
      tipo: 'error',
      codigo: 'acceso_bloqueado',
      reintentarEnSegundos: Math.ceil(BLOQUEO_MILISEGUNDOS / 1000),
    };
  }

  return { tipo: 'error', codigo: 'credenciales_invalidas' };
};

const prepararDispositivo = async (
  entrada: LoginEntrada,
  usuario: Usuario,
  ahora: Date,
  transaction: Transaction,
): Promise<{ dispositivo?: Dispositivo; error?: 'otra_sesion_activa' | 'datos_invalidos' }> => {
  const activo = await Dispositivo.findOne({
    where: { usuarioId: usuario.id, revocadoEn: null },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });

  if (activo && activo.id !== entrada.dispositivoId && !entrada.confirmar_cambio_dispositivo) {
    return { error: 'otra_sesion_activa' };
  }

  const destino =
    activo?.id === entrada.dispositivoId
      ? activo
      : await Dispositivo.findByPk(entrada.dispositivoId, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

  if (destino && destino.usuarioId !== usuario.id) {
    return { error: 'datos_invalidos' };
  }

  await Sesion.update(
    { revocadaEn: ahora },
    { where: { usuarioId: usuario.id, revocadaEn: null }, transaction },
  );

  if (activo && activo.id !== entrada.dispositivoId) {
    // RF-07: el dispositivo sustituido deja de recibir push desde el cambio confirmado.
    await activo.update({ revocadoEn: ahora, tokenExpo: null }, { transaction });
  }

  if (destino) {
    const cambios: { revocadoEn: null; tokenExpo?: string | null } = { revocadoEn: null };
    if (entrada.tokenExpo !== undefined) {
      cambios.tokenExpo = entrada.tokenExpo;
    }
    await destino.update(cambios, { transaction });
    return { dispositivo: destino };
  }

  const dispositivo = await Dispositivo.create(
    {
      id: entrada.dispositivoId,
      usuarioId: usuario.id,
      tokenExpo: entrada.tokenExpo ?? null,
      revocadoEn: null,
    },
    { transaction },
  );
  return { dispositivo };
};

export const autenticar = async (entrada: LoginEntrada): Promise<LoginResultado> => {
  const baseDatos = obtenerBaseDatos();
  const resultado = await baseDatos.transaction(async (transaction) => {
    await bloquearCorreo(entrada.correo, transaction);
    // RF-02: el reloj se toma después de serializar para no anteceder a una sesión concurrente.
    const ahora = await obtenerAhoraSerializado(transaction);

    const usuario = await Usuario.findOne({
      where: { correo: entrada.correo },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const intento = await IntentoAutenticacion.findOne({
      where: { correo: entrada.correo },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (intento?.bloqueadoHasta && intento.bloqueadoHasta.getTime() > ahora.getTime()) {
      return {
        tipo: 'error',
        codigo: 'acceso_bloqueado',
        reintentarEnSegundos: Math.max(
          1,
          Math.ceil((intento.bloqueadoHasta.getTime() - ahora.getTime()) / 1000),
        ),
      } satisfies ResultadoTransaccion;
    }

    if (intento?.bloqueadoHasta) {
      await intento.update(
        { intentosFallidos: 0, bloqueadoHasta: null, ultimoIntentoEn: ahora },
        { transaction },
      );
    }

    const contrasenaValida = await argon2.verify(
      usuario?.hashContrasena ?? HASH_FICTICIO,
      entrada.contrasena,
    );
    if (!contrasenaValida || usuario?.rol !== 'MERCHANT') {
      return registrarFallo(entrada.correo, intento, ahora, transaction);
    }

    await IntentoAutenticacion.destroy({
      where: { correo: entrada.correo },
      transaction,
    });

    const dispositivoPreparado = await prepararDispositivo(entrada, usuario, ahora, transaction);
    if (dispositivoPreparado.error || !dispositivoPreparado.dispositivo) {
      return {
        tipo: 'error',
        codigo: dispositivoPreparado.error ?? 'datos_invalidos',
      } satisfies ResultadoTransaccion;
    }

    const sesionId = randomUUID();
    const tokens = await crearTokens({
      usuarioId: usuario.id,
      rol: usuario.rol,
      sesionId,
      dispositivoId: dispositivoPreparado.dispositivo.id,
      ahora,
    });

    await Sesion.create(
      {
        id: sesionId,
        usuarioId: usuario.id,
        dispositivoId: dispositivoPreparado.dispositivo.id,
        hashTokenRenovacion: tokens.hashTokenRenovacion,
        expiraEn: tokens.renovacionExpiraEn,
        revocadaEn: null,
      },
      { transaction },
    );

    return {
      tipo: 'exito',
      datos: {
        usuario: {
          id: usuario.id,
          nombre: usuario.nombre,
          negocio: usuario.negocio,
          correo: usuario.correo,
          rol: 'MERCHANT',
          zonaHoraria: usuario.zonaHoraria,
        },
        sesion: {
          tokenAcceso: tokens.tokenAcceso,
          tokenRenovacion: tokens.tokenRenovacion,
          accesoExpiraEn: tokens.accesoExpiraEn.toISOString(),
          renovacionExpiraEn: tokens.renovacionExpiraEn.toISOString(),
          dispositivoId: dispositivoPreparado.dispositivo.id,
        },
      },
    } satisfies ResultadoTransaccion;
  });

  if (resultado.tipo === 'error') {
    throw new ErrorAuth(resultado.codigo, resultado.reintentarEnSegundos);
  }

  return resultado.datos;
};

const coincideHashToken = (token: string, hashEsperado: string): boolean => {
  const hashRecibido = createHash('sha256').update(token).digest();
  const hashGuardado = Buffer.from(hashEsperado, 'hex');
  return hashGuardado.length === hashRecibido.length && timingSafeEqual(hashRecibido, hashGuardado);
};

export const renovarSesion = async (tokenRenovacion: string): Promise<RenovacionResultado> => {
  const verificacion = await verificarTokenRenovacion(tokenRenovacion);
  if (!verificacion.valido) {
    throw new ErrorAuth(verificacion.causa === 'vencido' ? 'token_vencido' : 'token_invalido');
  }

  const { usuarioId, sesionId, dispositivoId } = verificacion.claims;
  const [usuario, sesion, dispositivo] = await Promise.all([
    Usuario.findByPk(usuarioId),
    Sesion.findByPk(sesionId),
    Dispositivo.findByPk(dispositivoId),
  ]);
  const ahora = new Date();

  // RF-02 CA4/RF-05: la identidad y pertenencia se derivan del refresh verificado.
  if (
    usuario?.rol !== 'MERCHANT' ||
    sesion?.usuarioId !== usuarioId ||
    sesion.dispositivoId !== dispositivoId ||
    sesion.revocadaEn !== null ||
    dispositivo?.usuarioId !== usuarioId ||
    dispositivo.revocadoEn !== null ||
    !coincideHashToken(tokenRenovacion, sesion.hashTokenRenovacion)
  ) {
    throw new ErrorAuth('sesion_revocada');
  }

  if (sesion.expiraEn.getTime() <= ahora.getTime()) {
    throw new ErrorAuth('token_vencido');
  }

  const acceso = await crearTokenAcceso({
    usuarioId,
    rol: usuario.rol,
    sesionId,
    dispositivoId,
    ahora,
  });

  return {
    tokenAcceso: acceso.tokenAcceso,
    accesoExpiraEn: acceso.accesoExpiraEn.toISOString(),
  };
};
