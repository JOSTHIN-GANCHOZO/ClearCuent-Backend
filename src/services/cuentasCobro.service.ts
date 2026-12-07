import { randomUUID } from 'node:crypto';
import { obtenerBaseDatos } from '../config/baseDatos.js';
import { CuentaCobro, Usuario } from '../models/index.js';
import type { Datos, Cambios } from '../schemas/cuentaCobro.schema.js';

const salida = (c: CuentaCobro) => ({
  id: c.id,
  posicion: c.posicion,
  banco: c.banco,
  tipo_cuenta: c.tipoCuenta,
  numero_cuenta: c.numeroCuenta,
  titular: c.titular,
});
export const listar = async (usuarioId: string) =>
  (await CuentaCobro.findAll({ where: { usuarioId }, order: [['posicion', 'ASC']] })).map(salida);

export const crear = (usuarioId: string, d: Datos) =>
  obtenerBaseDatos().transaction(async (transaction) => {
    // RF-06 CA3: serializar incluso cuando aún no hay cuentas. El índice único y CHECK respaldan el límite.
    await Usuario.findByPk(usuarioId, {
      attributes: ['id'],
      transaction,
      lock: transaction.LOCK.UPDATE,
      rejectOnEmpty: true,
    });
    const filas = await CuentaCobro.findAll({
      attributes: ['posicion'],
      where: { usuarioId },
      transaction,
    });
    const posicion = [1, 2, 3, 4, 5].find((p) => !filas.some((f) => f.posicion === p));
    if (!posicion) return null;
    return salida(
      await CuentaCobro.create(
        {
          id: randomUUID(),
          usuarioId,
          posicion,
          banco: d.banco,
          tipoCuenta: d.tipo_cuenta,
          numeroCuenta: d.numero_cuenta,
          titular: d.titular,
        },
        { transaction },
      ),
    );
  });
export const editar = async (usuarioId: string, id: string, d: Cambios) => {
  const [, filas] = await CuentaCobro.update(
    {
      ...(d.banco !== undefined && { banco: d.banco }),
      ...(d.tipo_cuenta !== undefined && { tipoCuenta: d.tipo_cuenta }),
      ...(d.numero_cuenta !== undefined && { numeroCuenta: d.numero_cuenta }),
      ...(d.titular !== undefined && { titular: d.titular }),
    },
    { where: { usuarioId, id }, returning: true },
  );
  return filas[0] ? salida(filas[0]) : null;
};
export const eliminar = (usuarioId: string, id: string) =>
  CuentaCobro.destroy({ where: { usuarioId, id } });
