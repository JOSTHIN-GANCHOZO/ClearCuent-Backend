import { createHmac, timingSafeEqual } from 'node:crypto';

import { QueryTypes, UniqueConstraintError, type Transaction } from 'sequelize';

import { obtenerBaseDatos } from '../config/baseDatos.js';
import { obtenerSecretoCursorSync } from '../config/entorno.js';
import { Cliente, OperacionSync } from '../models/index.js';
import type { PushSyncEntrada } from '../schemas/sync.schema.js';
import { serializarCliente } from './clientes.service.js';

type ResultadoOperacion = {
  id_operacion: string;
  resultado: 'aceptada' | 'duplicada' | 'rechazada';
  resultado_original: 'aceptada' | 'rechazada' | null;
  codigo: string | null;
  motivo: string | null;
  comprobante_definitivo: null;
  revisar: false;
  registros: { cliente: ReturnType<typeof serializarCliente> } | null;
  diferencias: never[];
};

const resultadoRechazado = (idOperacion: string, codigo: string, motivo: string): ResultadoOperacion => ({
  id_operacion: idOperacion,
  resultado: 'rechazada',
  resultado_original: null,
  codigo,
  motivo,
  comprobante_definitivo: null,
  revisar: false,
  registros: null,
  diferencias: [],
});

const procesarOperacion = async (
  usuarioId: string,
  dispositivoId: string,
  operacion: PushSyncEntrada['operaciones'][number],
  transaction: Transaction,
): Promise<ResultadoOperacion> => {
  const existente = await OperacionSync.findByPk(operacion.id_operacion, { transaction });
  if (existente) {
    if (existente.usuarioId !== usuarioId) {
      return resultadoRechazado(operacion.id_operacion, 'registro_inexistente', 'La operación no está disponible');
    }
    const original = existente.respuesta as ResultadoOperacion;
    return { ...original, resultado: 'duplicada', resultado_original: original.resultado as 'aceptada' | 'rechazada' };
  }

  const yaExiste = await Cliente.findOne({ where: { id: operacion.entidad_id }, transaction });
  let respuesta: ResultadoOperacion;
  if (yaExiste) {
    // Esquema v1: una referencia ajena se trata como inexistente; no se revela su existencia.
    respuesta =
      yaExiste.usuarioId === usuarioId
        ? resultadoRechazado(operacion.id_operacion, 'datos_invalidos', 'El identificador del cliente ya está en uso')
        : resultadoRechazado(operacion.id_operacion, 'registro_inexistente', 'El cliente no está disponible');
  } else {
    const cliente = await Cliente.create(
      {
        id: operacion.entidad_id,
        usuarioId,
        nombre: operacion.datos.nombre,
        telefono: operacion.datos.telefono,
        direccion: operacion.datos.direccion ?? null,
        notas: operacion.datos.notas ?? null,
      },
      { transaction },
    );
    respuesta = {
      id_operacion: operacion.id_operacion,
      resultado: 'aceptada',
      resultado_original: null,
      codigo: null,
      motivo: null,
      comprobante_definitivo: null,
      revisar: false,
      registros: { cliente: serializarCliente(cliente) },
      diferencias: [],
    };
  }
  await OperacionSync.create(
    {
      idOperacion: operacion.id_operacion,
      usuarioId,
      dispositivoId,
      tipo: operacion.tipo,
      entidadId: operacion.entidad_id,
      fechaRecibida: new Date(),
      resultado: respuesta.resultado === 'aceptada' ? 'aceptada' : 'rechazada',
      respuesta,
    },
    { transaction },
  );
  return respuesta;
};

export const pushClientes = async (usuarioId: string, dispositivoId: string, entrada: PushSyncEntrada) => {
  if (entrada.dispositivo_id !== dispositivoId) throw new Error('sesion_revocada');
  const resultados: ResultadoOperacion[] = [];
  const baseDatos = obtenerBaseDatos();
  for (const operacion of entrada.operaciones) {
    try {
      resultados.push(
        await baseDatos.transaction((transaction) =>
          procesarOperacion(usuarioId, dispositivoId, operacion, transaction),
        ),
      );
    } catch (error) {
      if (!(error instanceof UniqueConstraintError)) throw error;
      // RF-48 CA2-CA3: una carrera puede ganar entre la lectura y el INSERT. La
      // transacción perdedora se reabre para devolver la respuesta ya persistida.
      resultados.push(
        await baseDatos.transaction((transaction) =>
          procesarOperacion(usuarioId, dispositivoId, operacion, transaction),
        ),
      );
    }
  }
  return { resultados };
};

type UltimaTerna = { actualizadoEn: string; tipoEntidad: 'clientes'; id: string };
type Cursor = {
  version: 1;
  usuarioId: string;
  snapshot: string;
  ultimo: UltimaTerna | null;
  confirmado: boolean;
};

const firmarCursor = (cursor: Cursor): string => {
  const datos = Buffer.from(JSON.stringify(cursor)).toString('base64url');
  const firma = createHmac('sha256', obtenerSecretoCursorSync()).update(datos).digest('base64url');
  return `${datos}.${firma}`;
};

const leerCursor = (valor: string, usuarioId: string): Cursor => {
  const [datos, firma] = valor.split('.');
  if (!datos || !firma) throw new Error('cursor_invalido');
  const esperada = createHmac('sha256', obtenerSecretoCursorSync()).update(datos).digest();
  const recibida = Buffer.from(firma, 'base64url');
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) throw new Error('cursor_invalido');
  const cursor = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8')) as Cursor;
  if (
    cursor.version !== 1 ||
    cursor.usuarioId !== usuarioId ||
    !cursor.snapshot ||
    typeof cursor.confirmado !== 'boolean' ||
    (cursor.ultimo !== null &&
      (cursor.ultimo.tipoEntidad !== 'clientes' ||
        !cursor.ultimo.id ||
        !cursor.ultimo.actualizadoEn))
  ) {
    throw new Error('cursor_invalido');
  }
  return cursor;
};

type ClienteCambio = {
  id: string;
  usuario_id: string;
  nombre: string;
  telefono: string;
  direccion: string | null;
  notas: string | null;
  recordatorios_activos: boolean;
  creado_en: string;
  actualizado_en: string;
};

const FORMATO_TIMESTAMP = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;

const obtenerSnapshot = async (): Promise<string> => {
  const [fila] = await obtenerBaseDatos().query<{ snapshot: string }>(
    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}) AS snapshot`,
    { type: QueryTypes.SELECT },
  );
  if (!fila) throw new Error('snapshot_no_disponible');
  return fila.snapshot;
};

export const obtenerCambiosClientes = async (usuarioId: string, desde: string | undefined, limite: number) => {
  const base: Cursor = desde
    ? leerCursor(desde, usuarioId)
    : { version: 1, usuarioId, snapshot: await obtenerSnapshot(), ultimo: null, confirmado: false };
  // Contrato §3: un cursor confirmado inicia un ciclo con nuevo snapshot; las páginas
  // intermedias conservan el snapshot fijado en la primera página.
  const cursor: Cursor = base.confirmado
    ? { ...base, snapshot: await obtenerSnapshot(), confirmado: false }
    : base;
  // PostgreSQL conserva microsegundos y JavaScript Date no. El cursor y la comparación
  // usan texto UTC de seis decimales para no repetir ni saltar la fila límite.
  const filas = await obtenerBaseDatos().query<ClienteCambio>(
    `SELECT id, usuario_id, nombre, telefono, direccion, notas, recordatorios_activos,
      to_char(creado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}) AS creado_en,
      to_char(actualizado_en AT TIME ZONE 'UTC', ${FORMATO_TIMESTAMP}) AS actualizado_en
     FROM clientes
     WHERE usuario_id = :usuarioId
       AND actualizado_en <= CAST(:snapshot AS timestamptz)
       ${cursor.ultimo ? 'AND (actualizado_en, id) > (CAST(:ultimoActualizado AS timestamptz), CAST(:ultimoId AS uuid))' : ''}
     ORDER BY actualizado_en ASC, id ASC
     LIMIT :limite`,
    {
      replacements: {
        usuarioId,
        snapshot: cursor.snapshot,
        ...(cursor.ultimo
          ? { ultimoActualizado: cursor.ultimo.actualizadoEn, ultimoId: cursor.ultimo.id }
          : {}),
        limite: limite + 1,
      },
      type: QueryTypes.SELECT,
    },
  );
  const hayMas = filas.length > limite;
  const pagina = filas.slice(0, limite);
  const ultima = pagina.at(-1);
  const siguiente: Cursor = {
    version: 1,
    usuarioId,
    snapshot: cursor.snapshot,
    ultimo: ultima
      ? { actualizadoEn: ultima.actualizado_en, tipoEntidad: 'clientes', id: ultima.id }
      : cursor.ultimo,
    confirmado: !hayMas,
  };
  return {
    version_contrato: 1,
    cambios: {
      clientes: pagina, productos: [], ventas: [], items: [], cuotas: [], abonos: [],
      abonos_cuotas: [], egresos: [], recordatorios: [], configuracion_recordatorios: [],
    },
    siguiente_cursor: firmarCursor(siguiente),
    hay_mas: hayMas,
  };
};
