import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import argon2 from 'argon2';
import { Op, UniqueConstraintError, type Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import {
  Abono,
  Dispositivo,
  IntentoAutenticacion,
  Producto,
  Sesion,
  Usuario,
  VerificacionCorreo,
} from '../models/index.js';
import type {
  EditarPerfilEntrada,
  GoogleLoginEntrada,
  LoginEntrada,
  ReautenticacionPerfilEntrada,
} from '../schemas/auth.schema.js';
import { verificarIdTokenGoogle } from './googleAuth.service.js';
import { enviarConfirmacionEliminacionCuenta } from './correo.service.js';
import { eliminarObjetoR2 } from './almacenamientoR2.service.js';
import type { RegistroEntrada } from '../schemas/registro.schema.js';
import { bloquearCorreo, obtenerAhoraSerializado } from '../utils/transacciones.js';
import { crearHashComprobante, crearHmacCorreo } from '../utils/verificacionCorreo.js';
import {
  crearTokenAcceso,
  crearTokenRenovacionRotado,
  crearTokens,
  verificarTokenRenovacion,
  type ClaimsTokenAcceso,
} from './tokens.service.js';
import { registrarEventoAuditoriaSeguro } from './auditoria.service.js';

const MAXIMO_INTENTOS = 5;
const BLOQUEO_MILISEGUNDOS = 15 * 60 * 1000;
// RF-01 CA4/RN 5.5.2: Argon2id con los parámetros del contrato de autenticación.
const ARGON2_MEMORIA_KIB = 19456;
const ARGON2_TIEMPO = 2;
const ARGON2_PARALELISMO = 1;

// RF-02 CA2/RN 5.5.3: verificación real para correos ausentes sin almacenar una clave real.
const HASH_FICTICIO =
  '$argon2id$v=19$m=19456,t=2,p=1$9X34RAhsgAukd2d3Gy+t5w$0jHx/WueujJ1m6PxSlR9eA51q8BARDKWTXW9Nc7xD1M';

export type CodigoErrorAuth =
  | 'credenciales_invalidas'
  | 'acceso_bloqueado'
  | 'acceso_denegado'
  | 'otra_sesion_activa'
  | 'dispositivo_en_uso'
  | 'datos_invalidos'
  | 'correo_ya_registrado'
  | 'codigo_invalido_o_vencido'
  | 'comprobante_invalido_o_vencido'
  | 'servicio_no_disponible'
  | 'token_expo_en_uso'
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
  tokenRenovacion: string;
  renovacionExpiraEn: string;
}

interface PerfilSesionResultado {
  usuario: LoginResultado['usuario'];
}

type ResultadoTransaccion =
  | { tipo: 'exito'; datos: LoginResultado }
  | { tipo: 'error'; codigo: CodigoErrorAuth; reintentarEnSegundos?: number };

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
  entrada: Pick<LoginEntrada, 'dispositivoId' | 'tokenExpo' | 'confirmar_cambio_dispositivo'>,
  usuario: Usuario,
  ahora: Date,
  transaction: Transaction,
): Promise<{
  dispositivo?: Dispositivo;
  error?: 'otra_sesion_activa' | 'dispositivo_en_uso';
}> => {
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
    return { error: 'dispositivo_en_uso' };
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
  try {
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
        familiaId: sesionId,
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
  } catch (error) {
    if (error instanceof ErrorAuth) throw error;
    // La comprobación previa no evita una colisión concurrente del UUID.
    if (restriccionUnica(error) === 'dispositivos_pkey') {
      throw new ErrorAuth('dispositivo_en_uso');
    }
    throw error;
  }
};

export const reautenticarPerfil = async (
  identidad: ClaimsTokenAcceso,
  entrada: ReautenticacionPerfilEntrada,
): Promise<PerfilSesionResultado> => {
  const resultado = await obtenerBaseDatos().transaction(async (transaction) => {
    const usuarioInicial = await Usuario.findByPk(identidad.usuarioId, { transaction });
    if (!usuarioInicial) {
      return { tipo: 'error', codigo: 'sesion_revocada' } satisfies ResultadoTransaccion;
    }

    await bloquearCorreo(usuarioInicial.correo, transaction);
    const ahora = await obtenerAhoraSerializado(transaction);
    const [usuario, sesion, dispositivo, intento] = await Promise.all([
      Usuario.findByPk(identidad.usuarioId, { transaction, lock: transaction.LOCK.UPDATE }),
      Sesion.findByPk(identidad.sesionId, { transaction, lock: transaction.LOCK.UPDATE }),
      Dispositivo.findByPk(identidad.dispositivoId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      }),
      IntentoAutenticacion.findOne({
        where: { correo: usuarioInicial.correo },
        transaction,
        lock: transaction.LOCK.UPDATE,
      }),
    ]);

    // Enmienda A3/RNF-17: access, usuario, sesión y dispositivo deben conservar la misma identidad activa.
    if (
      usuario?.rol !== 'MERCHANT' ||
      identidad.rol !== 'MERCHANT' ||
      usuario.correo !== usuarioInicial.correo ||
      sesion?.usuarioId !== identidad.usuarioId ||
      sesion.dispositivoId !== identidad.dispositivoId ||
      sesion.revocadaEn !== null ||
      sesion.expiraEn.getTime() <= ahora.getTime() ||
      dispositivo?.usuarioId !== identidad.usuarioId ||
      dispositivo.revocadoEn !== null
    ) {
      return { tipo: 'error', codigo: 'sesion_revocada' } satisfies ResultadoTransaccion;
    }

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

    const contrasenaValida = await argon2.verify(usuario.hashContrasena ?? HASH_FICTICIO, entrada.contrasena);
    if (!contrasenaValida) {
      // RF-02 CA3/Enmienda A3: comparte el conteo atómico por correo del login.
      return registrarFallo(usuario.correo, intento, ahora, transaction);
    }

    await IntentoAutenticacion.destroy({ where: { correo: usuario.correo }, transaction });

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
      },
    } satisfies { tipo: 'exito'; datos: PerfilSesionResultado };
  });

  if (resultado.tipo === 'error') {
    throw new ErrorAuth(resultado.codigo, resultado.reintentarEnSegundos);
  }
  return resultado.datos;
};

// RF-04 CA1: revoca el sid de forma idempotente; el refresh queda invalidado por la sesión.
export const cerrarSesion = async (identidad: ClaimsTokenAcceso): Promise<void> => {
  const resultado = await obtenerBaseDatos().transaction(async (transaction) => {
    const [usuario, sesion] = await Promise.all([
      Usuario.findByPk(identidad.usuarioId, { transaction }),
      Sesion.findByPk(identidad.sesionId, { transaction, lock: transaction.LOCK.UPDATE }),
    ]);

    if (
      usuario?.rol !== 'MERCHANT' ||
      identidad.rol !== 'MERCHANT' ||
      sesion?.usuarioId !== identidad.usuarioId ||
      sesion.dispositivoId !== identidad.dispositivoId
    ) {
      return { tipo: 'error', codigo: 'sesion_revocada' } as const;
    }

    if (sesion.revocadaEn === null) {
      const ahora = await obtenerAhoraSerializado(transaction);
      await sesion.update({ revocadaEn: ahora }, { transaction });
    }

    return { tipo: 'exito' } as const;
  });

  if (resultado.tipo === 'error') {
    throw new ErrorAuth(resultado.codigo);
  }
};

// RF-04 CA1/RF-05: un access firmado no autoriza si su sid o dispositivo ya fue revocado.
export const validarSesionAccesoActiva = async (identidad: ClaimsTokenAcceso): Promise<void> => {
  const [usuario, sesion, dispositivo] = await Promise.all([
    Usuario.findByPk(identidad.usuarioId),
    Sesion.findByPk(identidad.sesionId),
    Dispositivo.findByPk(identidad.dispositivoId),
  ]);
  const ahora = new Date();
  if (
    usuario?.rol !== identidad.rol ||
    sesion?.usuarioId !== identidad.usuarioId ||
    sesion.dispositivoId !== identidad.dispositivoId ||
    sesion.revocadaEn !== null ||
    sesion.expiraEn.getTime() <= ahora.getTime() ||
    dispositivo?.usuarioId !== identidad.usuarioId ||
    dispositivo.revocadoEn !== null
  ) {
    throw new ErrorAuth('sesion_revocada');
  }
};

const restriccionUnica = (error: unknown): string | undefined => {
  if (!(error instanceof UniqueConstraintError)) {
    return undefined;
  }
  const original = error.original as Error & { constraint?: string };
  return typeof original.constraint === 'string' ? original.constraint : undefined;
};

// RF-01 CA1–CA4/RN 5.5.5: registro público, siempre MERCHANT; CA5 queda fuera de esta entrega.
export const registrar = async (entrada: RegistroEntrada): Promise<LoginResultado> => {
  const baseDatos = obtenerBaseDatos();
  let correoHmac: string;
  let hashComprobante: string;
  try {
    correoHmac = crearHmacCorreo(entrada.correo);
    hashComprobante = crearHashComprobante(entrada.comprobanteVerificacion);
  } catch {
    throw new ErrorAuth('servicio_no_disponible');
  }

  try {
    return await baseDatos.transaction(async (transaction) => {
      // AM-48: el bloqueo por correo serializa el consumo del comprobante con la verificación.
      await bloquearCorreo(entrada.correo, transaction);
      // Un único reloj del servidor para las tres marcas de aceptación (contrato Incremento A).
      const ahora = await obtenerAhoraSerializado(transaction);

      const correoExistente = await Usuario.findOne({
        where: { correo: entrada.correo },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (correoExistente) {
        throw new ErrorAuth('correo_ya_registrado');
      }

      // AM-48/RF-01 CA6: sin un comprobante vigente, ligado al correo y no usado, no se crea la cuenta.
      const verificacion = await VerificacionCorreo.findOne({
        where: { hashComprobante },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (
        !verificacion ||
        verificacion.correoHmac !== correoHmac ||
        verificacion.verificadoEn === null ||
        verificacion.usadoEn !== null ||
        verificacion.invalidadoEn !== null ||
        verificacion.expiraComprobanteEn === null ||
        verificacion.expiraComprobanteEn.getTime() <= ahora.getTime()
      ) {
        throw new ErrorAuth('codigo_invalido_o_vencido');
      }

      // Enmienda A1: no se toca un dispositivo ajeno que ya usa este token.
      if (entrada.tokenExpo) {
        const tokenEnUso = await Dispositivo.findOne({
          where: { tokenExpo: entrada.tokenExpo },
          transaction,
        });
        if (tokenEnUso) {
          throw new ErrorAuth('token_expo_en_uso');
        }
      }

      const hashContrasena = await argon2.hash(entrada.contrasena, {
        type: argon2.argon2id,
        memoryCost: ARGON2_MEMORIA_KIB,
        timeCost: ARGON2_TIEMPO,
        parallelism: ARGON2_PARALELISMO,
      });

      const usuarioId = randomUUID();
      const sesionId = randomUUID();

      await Usuario.create(
        {
          id: usuarioId,
          nombre: entrada.nombre,
          negocio: entrada.negocio,
          correo: entrada.correo,
          hashContrasena,
          rol: 'MERCHANT',
          zonaHoraria: entrada.zonaHoraria,
          politicaAceptadaEn: ahora,
          terminosAceptadosEn: ahora,
          mayoriaEdadDeclaradaEn: ahora,
        },
        { transaction },
      );

      await Dispositivo.create(
        {
          id: entrada.dispositivoId,
          usuarioId,
          tokenExpo: entrada.tokenExpo ?? null,
          revocadoEn: null,
        },
        { transaction },
      );

      const tokens = await crearTokens({
        usuarioId,
        rol: 'MERCHANT',
        sesionId,
        dispositivoId: entrada.dispositivoId,
        ahora,
      });

      await Sesion.create(
        {
          id: sesionId,
          familiaId: sesionId,
          usuarioId,
          dispositivoId: entrada.dispositivoId,
          hashTokenRenovacion: tokens.hashTokenRenovacion,
          expiraEn: tokens.renovacionExpiraEn,
          revocadaEn: null,
        },
        { transaction },
      );

      // AM-48: el comprobante se consume en la misma transacción que crea la cuenta.
      await verificacion.update(
        { usadoEn: ahora, usuarioId },
        { transaction },
      );

      return {
        usuario: {
          id: usuarioId,
          nombre: entrada.nombre,
          negocio: entrada.negocio,
          correo: entrada.correo,
          rol: 'MERCHANT',
          zonaHoraria: entrada.zonaHoraria,
        },
        sesion: {
          tokenAcceso: tokens.tokenAcceso,
          tokenRenovacion: tokens.tokenRenovacion,
          accesoExpiraEn: tokens.accesoExpiraEn.toISOString(),
          renovacionExpiraEn: tokens.renovacionExpiraEn.toISOString(),
          dispositivoId: entrada.dispositivoId,
        },
      };
    });
  } catch (error) {
    if (error instanceof ErrorAuth) {
      throw error;
    }
    const restriccion = restriccionUnica(error);
    if (restriccion === 'usuarios_correo_unique') {
      throw new ErrorAuth('correo_ya_registrado');
    }
    if (restriccion === 'dispositivos_token_expo_unique') {
      throw new ErrorAuth('token_expo_en_uso');
    }
    // Mejora multicuenta aprobada: el UUID ya vinculado no revela datos de su propietario.
    if (restriccion === 'dispositivos_pkey') {
      throw new ErrorAuth('dispositivo_en_uso');
    }
    if (restriccion) {
      throw new ErrorAuth('datos_invalidos');
    }
    throw error;
  }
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
  const resultadoTx = await obtenerBaseDatos().transaction(async (transaction) => {
    // RF-04 CA1 + RFC 9700 §4.14: el bloqueo serializa rotación, reutilización y logout sobre el sid.
    const sesion = await Sesion.findByPk(sesionId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const [usuario, dispositivo] = await Promise.all([
      Usuario.findByPk(usuarioId, { transaction }),
      Dispositivo.findByPk(dispositivoId, { transaction }),
    ]);
    const ahora = await obtenerAhoraSerializado(transaction);

    // RF-02 CA4/RF-05: la identidad y pertenencia se derivan del refresh verificado.
    if (
      usuario?.rol !== 'MERCHANT' ||
      sesion?.usuarioId !== usuarioId ||
      sesion.dispositivoId !== dispositivoId ||
      sesion.revocadaEn !== null ||
      dispositivo?.usuarioId !== usuarioId ||
      dispositivo.revocadoEn !== null
    ) {
      throw new ErrorAuth('sesion_revocada');
    }

    if (!coincideHashToken(tokenRenovacion, sesion.hashTokenRenovacion)) {
      const esReutilizacionAnterior =
        sesion.hashTokenAnterior !== null &&
        coincideHashToken(tokenRenovacion, sesion.hashTokenAnterior);
      if (esReutilizacionAnterior) {
        // RFC 9700 §4.14: reutilización confirmada -> revocar toda la familia y confirmar la transacción.
        await Sesion.update(
          { revocadaEn: ahora, reutilizadoDetectadoEn: ahora },
          {
            where: { familiaId: sesion.familiaId, revocadaEn: null },
            transaction,
          },
        );
        return {
          tipo: 'reutilizacion' as const,
          familiaId: sesion.familiaId,
          usuarioId,
          sesionId,
          dispositivoId,
        };
      }
      throw new ErrorAuth('sesion_revocada');
    }

    if (sesion.expiraEn.getTime() <= ahora.getTime()) {
      throw new ErrorAuth('token_vencido');
    }

    const [acceso, rotado] = await Promise.all([
      crearTokenAcceso({
        usuarioId,
        rol: usuario.rol,
        sesionId,
        dispositivoId,
        ahora,
      }),
      crearTokenRenovacionRotado({
        usuarioId,
        sesionId,
        dispositivoId,
        ahora,
        expiraEn: sesion.expiraEn,
      }),
    ]);

    await sesion.update(
      {
        hashTokenAnterior: sesion.hashTokenRenovacion,
        hashTokenRenovacion: rotado.hashTokenRenovacion,
        rotadoEn: ahora,
        ultimoUsoEn: ahora,
      },
      { transaction },
    );

    return {
      tipo: 'exito' as const,
      datos: {
        tokenAcceso: acceso.tokenAcceso,
        accesoExpiraEn: acceso.accesoExpiraEn.toISOString(),
        tokenRenovacion: rotado.tokenRenovacion,
        renovacionExpiraEn: sesion.expiraEn.toISOString(),
      },
    };
  });

  if (resultadoTx.tipo === 'reutilizacion') {
    await registrarEventoAuditoriaSeguro({
      actorId: resultadoTx.usuarioId,
      actorRol: 'MERCHANT',
      accion: 'sesion.refresh.reutilizacion',
      entidad: 'sesion',
      entidadId: resultadoTx.sesionId,
      resultado: 'bloqueado',
      motivo: 'reutilizacion_token_renovacion',
      metadatos: {
        familiaId: resultadoTx.familiaId,
        dispositivoId: resultadoTx.dispositivoId,
      },
    });
    throw new ErrorAuth('sesion_revocada');
  }

  return resultadoTx.datos;
};

export const editarPerfil = async (
  identidad: ClaimsTokenAcceso,
  cambios: EditarPerfilEntrada,
) => {
  const usuario = await Usuario.findByPk(identidad.usuarioId);
  if (usuario?.rol !== 'MERCHANT') throw new ErrorAuth('sesion_revocada');

  await usuario.update({
    ...(cambios.nombre !== undefined ? { nombre: cambios.nombre } : {}),
    ...(cambios.negocio !== undefined ? { negocio: cambios.negocio } : {}),
    ...(cambios.zona_horaria !== undefined ? { zonaHoraria: cambios.zona_horaria } : {}),
  });

  return {
    id: usuario.id,
    nombre: usuario.nombre,
    negocio: usuario.negocio,
    correo: usuario.correo,
    rol: 'MERCHANT' as const,
    zonaHoraria: usuario.zonaHoraria,
  };
};

// RF-55 CA1-CA5: verifica contraseña, elimina cuenta y datos en cascada, y notifica por correo.
export const eliminarCuenta = async (
  identidad: ClaimsTokenAcceso,
  contrasena: string,
): Promise<void> => {
  const { correo, clavesImagenes } = await obtenerBaseDatos().transaction(async (transaction) => {
    const usuario = await Usuario.findByPk(identidad.usuarioId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (usuario?.rol !== 'MERCHANT') throw new ErrorAuth('sesion_revocada');

    const valida = await argon2.verify(usuario.hashContrasena ?? HASH_FICTICIO, contrasena);
    if (!valida) throw new ErrorAuth('credenciales_invalidas');

    const productosConImagen = await Producto.findAll({
      attributes: ['imagenClave'],
      where: { usuarioId: usuario.id },
      transaction,
    });
    const abonosConComprobante = await Abono.findAll({
      attributes: ['comprobanteImagenClave'],
      where: { usuarioId: usuario.id },
      transaction,
    });
    const claves = [
      ...productosConImagen.map((p) => p.imagenClave),
      ...abonosConComprobante.map((a) => a.comprobanteImagenClave),
    ].filter((clave): clave is string => Boolean(clave));

    const correoUsuario = usuario.correo;
    // Esquema v1: operaciones_sync y dispositivos tienen FK diferida; se eliminan antes.
    await obtenerBaseDatos().query(
      'DELETE FROM operaciones_sync WHERE usuario_id = :usuarioId',
      { replacements: { usuarioId: usuario.id }, transaction },
    );
    await Sesion.destroy({ where: { usuarioId: usuario.id }, transaction });
    await Dispositivo.destroy({ where: { usuarioId: usuario.id }, transaction });
    await IntentoAutenticacion.destroy({ where: { correo: correoUsuario }, transaction });
    await obtenerBaseDatos().query(
      'DELETE FROM codigos_recuperacion WHERE usuario_id = :usuarioId',
      { replacements: { usuarioId: usuario.id }, transaction },
    );
    await VerificacionCorreo.destroy({
      where: { correoHmac: crearHmacCorreo(correoUsuario) },
      transaction,
    });
    await VerificacionCorreo.destroy({
      where: { usuarioId: usuario.id },
      transaction,
    });
    await usuario.destroy({ transaction });
    return { correo: correoUsuario, clavesImagenes: claves };
  });

  // Limpieza con reintento (en eliminarObjetoR2) de imágenes en Cloudflare R2 tras eliminar la cuenta.
  if (clavesImagenes.length > 0) {
    void Promise.all(clavesImagenes.map((clave) => eliminarObjetoR2(clave))).catch(() => undefined);
  }

  // RF-55 CA5: envío no bloqueante si el SMTP no está configurado en entorno local.
  void enviarConfirmacionEliminacionCuenta(correo).catch(() => undefined);
};

export type GoogleLoginResultado =
  | {
      requiereRegistro: true;
      perfilGoogle: { nombre: string; correo: string };
    }
  | ({ requiereRegistro: false } & LoginResultado);

export const autenticarConGoogle = async (
  entrada: GoogleLoginEntrada,
): Promise<GoogleLoginResultado> => {
  let perfil: Awaited<ReturnType<typeof verificarIdTokenGoogle>>;
  try {
    perfil = await verificarIdTokenGoogle(entrada.idToken);
  } catch (err) {
    if (err instanceof Error && err.message === 'google_no_configurado') {
      throw new ErrorAuth('servicio_no_disponible');
    }
    throw new ErrorAuth('credenciales_invalidas');
  }

  type ResultadoGoogleTx =
    | { tipo: 'error'; codigo: CodigoErrorAuth }
    | { tipo: 'requiere_registro'; perfilGoogle: { nombre: string; correo: string } }
    | { tipo: 'exito'; datos: GoogleLoginResultado };

  const baseDatos = obtenerBaseDatos();
  const resultado = await baseDatos.transaction<ResultadoGoogleTx>(async (transaction) => {
    await bloquearCorreo(perfil.correo, transaction);
    const ahora = await obtenerAhoraSerializado(transaction);

    let usuario = await Usuario.findOne({
      where: {
        [Op.or]: [{ googleSub: perfil.googleSub }, { correo: perfil.correo }],
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (usuario && usuario.rol !== 'MERCHANT') {
      return { tipo: 'error', codigo: 'acceso_denegado' as CodigoErrorAuth };
    }

    if (!usuario) {
      if (!entrada.negocio) {
        return {
          tipo: 'requiere_registro' as const,
          perfilGoogle: { nombre: perfil.nombre, correo: perfil.correo },
        };
      }
      usuario = await Usuario.create(
        {
          id: randomUUID(),
          nombre: perfil.nombre,
          negocio: entrada.negocio,
          correo: perfil.correo,
          hashContrasena: null,
          googleSub: perfil.googleSub,
          rol: 'MERCHANT',
          zonaHoraria: entrada.zonaHoraria ?? 'America/Guayaquil',
          politicaAceptadaEn: ahora,
          terminosAceptadosEn: ahora,
          mayoriaEdadDeclaradaEn: ahora,
        },
        { transaction },
      );
    } else if (!usuario.googleSub) {
      usuario.googleSub = perfil.googleSub;
      await usuario.save({ transaction });
    }

    const dispositivoPreparado = await prepararDispositivo(
      {
        dispositivoId: entrada.dispositivoId,
        tokenExpo: entrada.tokenExpo ?? null,
        confirmar_cambio_dispositivo: entrada.confirmar_cambio_dispositivo,
      },
      usuario,
      ahora,
      transaction,
    );
    if (dispositivoPreparado.error || !dispositivoPreparado.dispositivo) {
      return {
        tipo: 'error' as const,
        codigo: dispositivoPreparado.error ?? 'datos_invalidos',
      };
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
        familiaId: sesionId,
        usuarioId: usuario.id,
        dispositivoId: dispositivoPreparado.dispositivo.id,
        hashTokenRenovacion: tokens.hashTokenRenovacion,
        expiraEn: tokens.renovacionExpiraEn,
        revocadaEn: null,
      },
      { transaction },
    );

    return {
      tipo: 'exito' as const,
      datos: {
        requiereRegistro: false as const,
        usuario: {
          id: usuario.id,
          nombre: usuario.nombre,
          negocio: usuario.negocio,
          correo: usuario.correo,
          rol: 'MERCHANT' as const,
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
    };
  });

  if (resultado.tipo === 'error') {
    throw new ErrorAuth(resultado.codigo);
  }
  if (resultado.tipo === 'requiere_registro') {
    return {
      requiereRegistro: true,
      perfilGoogle: resultado.perfilGoogle,
    };
  }
  return resultado.datos;
};
