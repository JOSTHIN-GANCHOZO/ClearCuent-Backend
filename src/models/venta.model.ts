import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Venta extends Model {
  declare id: string;
  declare usuarioId: string;
  declare clienteId: string | null;
  declare modalidad: 'contado' | 'credito';
  declare total: number;
  declare fecha: string;
  declare numeroCuotas: number | null;
  declare frecuencia: 'semanal' | 'quincenal' | 'mensual' | null;
  declare estado: 'pagada' | 'abonada' | 'pendiente' | 'vencida' | 'anulada';
  declare motivoAnulacion: string | null;
  declare revisar: boolean;
  declare codigoComprobante: string | null;
  declare codigoProvisional: string | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarVenta = (sequelize: Sequelize): typeof Venta => {
  Venta.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      // RF-16 CA2: en contado el cliente es opcional (cliente_id NULL).
      clienteId: { type: DataTypes.UUID, allowNull: true, field: 'cliente_id' },
      modalidad: { type: DataTypes.STRING(7), allowNull: false },
      total: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      // Esquema v1: contado exige numero_cuotas y frecuencia NULL (sin cronograma).
      numeroCuotas: { type: DataTypes.SMALLINT, allowNull: true, field: 'numero_cuotas' },
      frecuencia: { type: DataTypes.STRING(10), allowNull: true },
      estado: { type: DataTypes.STRING(10), allowNull: false },
      motivoAnulacion: { type: DataTypes.STRING(500), allowNull: true, field: 'motivo_anulacion' },
      revisar: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      codigoComprobante: {
        type: DataTypes.STRING(6),
        allowNull: true,
        field: 'codigo_comprobante',
      },
      codigoProvisional: {
        type: DataTypes.STRING(8),
        allowNull: true,
        field: 'codigo_provisional',
      },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'ventas',
      modelName: 'Venta',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Venta;
};
