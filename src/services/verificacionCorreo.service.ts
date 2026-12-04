import { randomUUID } from 'node:crypto';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { Usuario, VerificacionCorreo } from '../models/index.js';
import type {
  ConfirmacionVerificacionEntrada,
  SolicitudVerificacionEntrada,
} from '../schemas/verificacionCorreo.schema.js';
import { bloquearCorreo, obtenerAhoraSerializado } from '../utils/transacciones.js';
import {
  compararHash,
  crearHashCodigo,
  crearHashComprobante,
  crearHmacCorreo,
  generarCodigoVerificacion,
  generarComprobanteVerificacion,
  MAXIMO_INTENTOS_CODIGO,
  VIGENCIA_CODIGO_MILISEGUNDOS,
  VIGENCIA_COMPROBANTE_MILISEGUNDOS,
} from '../utils/verificacionCorreo.js';
import { ErrorAuth } from './auth.service.js';
import { enviarCodigoVerificacion } from './correo.service.js';

interface ComprobanteResultado {
  comprobanteVerificacion: string;
}

type ConfirmacionResultado =
  | { tipo: 'invalido' }
  | { tipo: 'exito'; comprobanteVerificacion: string };

const prepararHmac = (correo: string): string => {
  try {
    return crearHmacCorreo(correo);
  } catch {
    // Sin secreto configurado no se puede verificar ni registrar de forma segura.
    throw new ErrorAuth('servicio_no_disponible');
  }
};

const invalidarCodigo = async (id: string, hashCodigo: string): Promise<void> => {
  try {
    await VerificacionCorreo.update(
      { invalidadoEn: new Date() },
      { where: { id, hashCodigo, usadoEn: null } },
    );
  } catch {
    // No se registra el código ni el correo; el fallo original de SMTP prevalece.
    console.error('No fue posible invalidar un código de verificación no enviado');
  }
};

// AM-48/RF-01 CA6: el correo se verifica antes de solicitar los datos de la cuenta.
export const solicitarVerificacionCorreo = async (
  entrada: SolicitudVerificacionEntrada,
): Promise<void> => {
  const correoHmac = prepararHmac(entrada.correo);
  let codigo = '';
  let id = '';
  let hashCodigo = '';

  await obtenerBaseDatos().transaction(async (transaction) => {
    // El mismo bloqueo por correo serializa solicitud, confirmación y registro.
    await bloquearCorreo(entrada.correo, transaction);
    const ahora = await obtenerAhoraSerializado(transaction);

    const usuario = await Usuario.findOne({
      where: { correo: entrada.correo },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (usuario) {
      throw new ErrorAuth('correo_ya_registrado');
    }

    const existente = await VerificacionCorreo.findOne({
      where: { correoHmac },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    codigo = generarCodigoVerificacion();
    hashCodigo = crearHashCodigo(correoHmac, codigo);
    const expiraCodigoEn = new Date(ahora.getTime() + VIGENCIA_CODIGO_MILISEGUNDOS);

    if (existente) {
      if (existente.usadoEn !== null) {
        // Defensa ante evidencia inconsistente: un correo consumido ya no puede registrarse.
        throw new ErrorAuth('correo_ya_registrado');
      }
      await existente.update(
        {
          hashCodigo,
          intentosFallidos: 0,
          expiraCodigoEn,
          verificadoEn: null,
          hashComprobante: null,
          expiraComprobanteEn: null,
          invalidadoEn: null,
        },
        { transaction },
      );
      id = existente.id;
      return;
    }

    const creada = await VerificacionCorreo.create(
      {
        id: randomUUID(),
        correoHmac,
        hashCodigo,
        intentosFallidos: 0,
        expiraCodigoEn,
      },
      { transaction },
    );
    id = creada.id;
  });

  try {
    // La transacción ya liberó el bloqueo; el envío no retiene la fila durante la red.
    await enviarCodigoVerificacion(entrada.correo, codigo);
  } catch {
    await invalidarCodigo(id, hashCodigo);
    throw new ErrorAuth('servicio_no_disponible');
  }
};

export const confirmarVerificacionCorreo = async (
  entrada: ConfirmacionVerificacionEntrada,
): Promise<ComprobanteResultado> => {
  const correoHmac = prepararHmac(entrada.correo);

  const resultado = await obtenerBaseDatos().transaction<ConfirmacionResultado>(
    async (transaction) => {
      await bloquearCorreo(entrada.correo, transaction);
      const ahora = await obtenerAhoraSerializado(transaction);

      const verificacion = await VerificacionCorreo.findOne({
        where: { correoHmac },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (
        !verificacion ||
        verificacion.usadoEn !== null ||
        verificacion.invalidadoEn !== null ||
        verificacion.verificadoEn !== null ||
        verificacion.expiraCodigoEn.getTime() <= ahora.getTime() ||
        verificacion.intentosFallidos >= MAXIMO_INTENTOS_CODIGO
      ) {
        return { tipo: 'invalido' };
      }

      const hashRecibido = crearHashCodigo(correoHmac, entrada.codigo);
      if (!compararHash(hashRecibido, verificacion.hashCodigo)) {
        const intentosFallidos = Math.min(
          verificacion.intentosFallidos + 1,
          MAXIMO_INTENTOS_CODIGO,
        );
        // AM-48: el intento fallido se confirma antes de responder 400; si se lanzara
        // dentro de la transacción, el contador de 5 intentos se revertiría.
        await verificacion.update(
          {
            intentosFallidos,
            invalidadoEn: intentosFallidos >= MAXIMO_INTENTOS_CODIGO ? ahora : null,
          },
          { transaction },
        );
        return { tipo: 'invalido' };
      }

      // AM-48: el comprobante se entrega una sola vez y solo se persiste su SHA-256.
      const comprobanteVerificacion = generarComprobanteVerificacion();
      await verificacion.update(
        {
          verificadoEn: ahora,
          hashComprobante: crearHashComprobante(comprobanteVerificacion),
          expiraComprobanteEn: new Date(ahora.getTime() + VIGENCIA_COMPROBANTE_MILISEGUNDOS),
        },
        { transaction },
      );

      return { tipo: 'exito', comprobanteVerificacion };
    },
  );

  if (resultado.tipo === 'invalido') {
    throw new ErrorAuth('codigo_invalido_o_vencido');
  }
  return { comprobanteVerificacion: resultado.comprobanteVerificacion };
};
