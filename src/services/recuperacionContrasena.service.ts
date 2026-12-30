import { randomUUID } from 'node:crypto';

import argon2 from 'argon2';
import { Op, type Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import {
  CodigoRecuperacion,
  ControlOperacion,
  IntentoAutenticacion,
  Sesion,
  SesionWeb,
  Usuario,
} from '../models/index.js';
import type {
  ConfirmacionRecuperacionEntrada,
  RestablecimientoContrasenaEntrada,
  SolicitudRecuperacionEntrada,
} from '../schemas/recuperacionContrasena.schema.js';
import {
  compararHashRecuperacion,
  crearHashCodigoRecuperacion,
  crearHashComprobanteRecuperacion,
  generarComprobanteRecuperacion,
  generarCodigoRecuperacion,
  MAXIMO_INTENTOS_RECUPERACION,
  VIGENCIA_COMPROBANTE_RECUPERACION_MILISEGUNDOS,
  VIGENCIA_RECUPERACION_MILISEGUNDOS,
} from '../utils/recuperacionContrasena.js';
import { bloquearCorreo, obtenerAhoraSerializado } from '../utils/transacciones.js';
import { ErrorAuth } from './auth.service.js';
import * as correoServicio from './correo.service.js';

const ARGON2_MEMORIA_KIB = 19456;
const ARGON2_TIEMPO = 2;
const ARGON2_PARALELISMO = 1;
const MAXIMO_REINTENTOS_COLISION = 10;
const USUARIO_FICTICIO_ID = '00000000-0000-4000-8000-000000000000';
const CODIGO_FICTICIO = '000000';

interface CodigoPreparado {
  id: string;
  hashCodigo: string;
  codigo: string;
  correo: string;
}

const obtenerCodigoSinColision = async (
  usuarioId: string,
  transaction: Transaction,
): Promise<{ codigo: string; hashCodigo: string } | null> => {
  for (let intento = 0; intento < MAXIMO_REINTENTOS_COLISION; intento += 1) {
    const codigo = generarCodigoRecuperacion();
    const hashCodigo = crearHashCodigoRecuperacion(usuarioId, codigo);
    const existente = await CodigoRecuperacion.findOne({
      where: { hashCodigo },
      attributes: ['id'],
      transaction,
    });
    if (!existente) return { codigo, hashCodigo };
  }
  return null;
};

const obtenerComprobanteSinColision = async (
  transaction: Transaction,
): Promise<{ comprobante: string; hashComprobante: string } | null> => {
  for (let intento = 0; intento < MAXIMO_REINTENTOS_COLISION; intento += 1) {
    const comprobante = generarComprobanteRecuperacion();
    const hashComprobante = crearHashComprobanteRecuperacion(comprobante);
    const existente = await CodigoRecuperacion.findOne({
      where: { hashComprobante },
      attributes: ['id'],
      transaction,
    });
    if (!existente) return { comprobante, hashComprobante };
  }
  return null;
};

const compararCodigoFicticio = (codigo: string): void => {
  const recibido = crearHashCodigoRecuperacion(USUARIO_FICTICIO_ID, codigo);
  const esperado = crearHashCodigoRecuperacion(USUARIO_FICTICIO_ID, CODIGO_FICTICIO);
  compararHashRecuperacion(recibido, esperado);
};

const invalidarTrasFalloEnvio = async (id: string, hashCodigo: string): Promise<void> => {
  try {
    await obtenerBaseDatos().transaction(async (transaction) => {
      const ahora = await obtenerAhoraSerializado(transaction);
      await CodigoRecuperacion.update(
        { invalidadoEn: ahora },
        {
          where: { id, hashCodigo, usadoEn: null, invalidadoEn: null },
          transaction,
        },
      );
    });
  } catch {
    // RF-03/RNF-04: el registro técnico no incluye correo, código ni secretos.
    console.error('No fue posible invalidar un código de recuperación no enviado');
  }
};

const enviarEnSegundoPlano = (preparado: CodigoPreparado): void => {
  void correoServicio
    .enviarCodigoRecuperacion(preparado.correo, preparado.codigo)
    .catch(async () => {
      await invalidarTrasFalloEnvio(preparado.id, preparado.hashCodigo);
      // RF-03/RNF-04: el fallo SMTP no altera el 202 ni registra datos personales.
      console.error('No fue posible enviar un código de recuperación');
    });
};

// RF-03 CA1/RNF-04: inexistente, ADMIN y fallo SMTP conservan el mismo 202 opaco.
export const solicitarRecuperacionContrasena = async (
  entrada: SolicitudRecuperacionEntrada,
): Promise<void> => {
  const preparado = await obtenerBaseDatos().transaction<CodigoPreparado | null>(
    async (transaction) => {
      await bloquearCorreo(entrada.correo, transaction);
      const ahora = await obtenerAhoraSerializado(transaction);
      const usuario = await Usuario.findOne({
        where: { correo: entrada.correo },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (usuario?.rol !== 'MERCHANT') return null;

      const codigoPreparado = await obtenerCodigoSinColision(usuario.id, transaction);
      await CodigoRecuperacion.update(
        { invalidadoEn: ahora },
        {
          where: {
            usuarioId: usuario.id,
            invalidadoEn: null,
            [Op.or]: [
              { usadoEn: { [Op.is]: null } },
              {
                hashComprobante: { [Op.not]: null },
                comprobanteUsadoEn: { [Op.is]: null },
              },
            ],
          },
          transaction,
        },
      );

      // RF-03: una colisión persistente no deja vigente el código anterior.
      if (!codigoPreparado) return null;

      const id = randomUUID();
      await CodigoRecuperacion.create(
        {
          id,
          usuarioId: usuario.id,
          hashCodigo: codigoPreparado.hashCodigo,
          intentosFallidos: 0,
          expiraEn: new Date(ahora.getTime() + VIGENCIA_RECUPERACION_MILISEGUNDOS),
        },
        { transaction },
      );
      return { id, correo: entrada.correo, ...codigoPreparado };
    },
  );

  if (preparado) enviarEnSegundoPlano(preparado);
};

interface ConfirmacionRecuperacionResultado {
  comprobanteRecuperacion: string;
  expiraEn: string;
}

type ResultadoConfirmacion =
  { tipo: 'invalido' } | { tipo: 'exito'; datos: ConfirmacionRecuperacionResultado };

// RF-03 CA2-CA4/RNF-04: confirma el código sin revelar existencia ni rol de la cuenta.
export const confirmarRecuperacionContrasena = async (
  entrada: ConfirmacionRecuperacionEntrada,
): Promise<ConfirmacionRecuperacionResultado> => {
  const resultado = await obtenerBaseDatos().transaction<ResultadoConfirmacion>(
    async (transaction) => {
      await bloquearCorreo(entrada.correo, transaction);
      const usuario = await Usuario.findOne({
        where: { correo: entrada.correo },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (usuario?.rol !== 'MERCHANT') {
        compararCodigoFicticio(entrada.codigo);
        return { tipo: 'invalido' };
      }

      const codigo = await CodigoRecuperacion.findOne({
        where: {
          usuarioId: usuario.id,
          usadoEn: { [Op.is]: null },
          invalidadoEn: { [Op.is]: null },
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      // RF-03 CA4: el reloj se lee tras los bloqueos para que la vigencia sea estricta.
      const ahora = await obtenerAhoraSerializado(transaction);
      const hashRecibido = crearHashCodigoRecuperacion(usuario.id, entrada.codigo);
      const hashEsperado =
        codigo?.hashCodigo ?? crearHashCodigoRecuperacion(USUARIO_FICTICIO_ID, CODIGO_FICTICIO);
      const coincide = compararHashRecuperacion(hashRecibido, hashEsperado);

      if (
        !codigo ||
        codigo.expiraEn.getTime() <= ahora.getTime() ||
        codigo.intentosFallidos >= MAXIMO_INTENTOS_RECUPERACION
      ) {
        return { tipo: 'invalido' };
      }

      if (!coincide) {
        const intentosFallidos = Math.min(
          codigo.intentosFallidos + 1,
          MAXIMO_INTENTOS_RECUPERACION,
        );
        await codigo.update(
          {
            intentosFallidos,
            invalidadoEn: intentosFallidos === MAXIMO_INTENTOS_RECUPERACION ? ahora : null,
          },
          { transaction },
        );
        return { tipo: 'invalido' };
      }

      const preparado = await obtenerComprobanteSinColision(transaction);
      if (!preparado) throw new ErrorAuth('servicio_no_disponible');

      const expiraEn = new Date(ahora.getTime() + VIGENCIA_COMPROBANTE_RECUPERACION_MILISEGUNDOS);
      await codigo.update(
        {
          usadoEn: ahora,
          hashComprobante: preparado.hashComprobante,
          expiraComprobanteEn: expiraEn,
        },
        { transaction },
      );
      return {
        tipo: 'exito',
        datos: {
          comprobanteRecuperacion: preparado.comprobante,
          expiraEn: expiraEn.toISOString(),
        },
      };
    },
  );

  if (resultado.tipo === 'invalido') throw new ErrorAuth('codigo_invalido_o_vencido');
  return resultado.datos;
};

type ResultadoRestablecimiento = 'exito' | 'invalido';

// RF-03 CA2-CA3: consume el comprobante y revoca sesiones en una sola transacción.
export const restablecerContrasena = async (
  entrada: RestablecimientoContrasenaEntrada,
): Promise<void> => {
  const resultado = await obtenerBaseDatos().transaction<ResultadoRestablecimiento>(
    async (transaction) => {
      const hashComprobante = crearHashComprobanteRecuperacion(entrada.comprobanteRecuperacion);
      const referencia = await CodigoRecuperacion.findOne({
        where: { hashComprobante },
        attributes: ['usuarioId'],
        transaction,
      });
      if (!referencia) return 'invalido';

      // RF-03 CA2: usuario → comprobante conserva el mismo orden de bloqueo que solicitud.
      const usuario = await Usuario.findByPk(referencia.usuarioId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const codigo = await CodigoRecuperacion.findOne({
        where: { hashComprobante },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      // RF-03 CA4: el reloj se lee tras los bloqueos para que la vigencia sea estricta.
      const ahora = await obtenerAhoraSerializado(transaction);
      if (
        !codigo ||
        codigo.usadoEn === null ||
        codigo.invalidadoEn !== null ||
        codigo.expiraComprobanteEn === null ||
        codigo.expiraComprobanteEn.getTime() <= ahora.getTime() ||
        codigo.comprobanteUsadoEn !== null
      ) {
        return 'invalido';
      }
      if (usuario?.rol !== 'MERCHANT') return 'invalido';

      const hashContrasena = await argon2.hash(entrada.nuevaContrasena, {
        type: argon2.argon2id,
        memoryCost: ARGON2_MEMORIA_KIB,
        timeCost: ARGON2_TIEMPO,
        parallelism: ARGON2_PARALELISMO,
      });

      await usuario.update({ hashContrasena }, { transaction });
      await codigo.update({ comprobanteUsadoEn: ahora }, { transaction });
      await CodigoRecuperacion.update(
        { invalidadoEn: ahora },
        {
          where: {
            usuarioId: usuario.id,
            id: { [Op.ne]: codigo.id },
            invalidadoEn: { [Op.is]: null },
          },
          transaction,
        },
      );
      await IntentoAutenticacion.destroy({
        where: { correo: usuario.correo },
        transaction,
      });
      await Sesion.update(
        { revocadaEn: ahora },
        {
          where: { usuarioId: usuario.id, revocadaEn: { [Op.is]: null } },
          transaction,
        },
      );
      // P0.2: invalidar también sesiones web activas y proteger el control exclusivo C-01 si la web era titular.
      await SesionWeb.update(
        { revocadoEn: ahora, motivoRevocacion: 'recuperacion_contrasena' },
        {
          where: { usuarioId: usuario.id, revocadoEn: { [Op.is]: null } },
          transaction,
        },
      );
      const control = await ControlOperacion.findByPk(usuario.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (
        control &&
        (control.estado === 'web_activo' ||
          control.titular === 'web' ||
          control.sesionWebId !== null ||
          control.estado === 'cesion_en_curso' ||
          control.estado === 'devolucion_en_curso')
      ) {
        await control.update(
          {
            estado: 'recuperacion_pendiente',
            titular: 'ninguno',
            sesionWebId: null,
            requiereConciliacion: true,
            motivoBloqueo: 'recuperacion_contrasena',
            version: Number(control.version) + 1,
          },
          { transaction },
        );
      }
      return 'exito';
    },
  );

  if (resultado === 'invalido') throw new ErrorAuth('comprobante_invalido_o_vencido');
};
