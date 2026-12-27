import { Cliente } from '../models/index.js';
import type { EditarClienteEntrada } from '../schemas/cliente.schema.js';

export class ErrorCliente extends Error {
  constructor(public readonly codigo: 'registro_inexistente') {
    super(codigo);
  }
}

export const serializarCliente = (cliente: Cliente) => ({
  id: cliente.id,
  usuario_id: cliente.usuarioId,
  nombre: cliente.nombre,
  telefono: cliente.telefono,
  direccion: cliente.direccion,
  notas: cliente.notas,
  recordatorios_activos: cliente.recordatoriosActivos,
  limite_credito:
    cliente.limiteCredito === null || cliente.limiteCredito === undefined
      ? null
      : Number(cliente.limiteCredito),
  creado_en: cliente.creadoEn.toISOString(),
  actualizado_en: cliente.actualizadoEn.toISOString(),
});

// RF-11 CA1-CA2/RN 5.6.7: edición online conserva el UUID referenciado por ventas.
export const editarCliente = async (
  usuarioId: string,
  clienteId: string,
  cambios: EditarClienteEntrada,
) => {
  const cliente = await Cliente.findOne({ where: { id: clienteId, usuarioId } });
  if (!cliente) throw new ErrorCliente('registro_inexistente');
  const cambiosDefinidos = Object.fromEntries(
    Object.entries(cambios)
      .filter(([, valor]) => valor !== undefined)
      .map(([campo, valor]) => [
        campo === 'recordatorios_activos'
          ? 'recordatoriosActivos'
          : campo === 'limite_credito'
            ? 'limiteCredito'
            : campo,
        valor,
      ]),
  );
  await cliente.update(cambiosDefinidos);
  return serializarCliente(cliente);
};
