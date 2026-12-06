import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Venta extends Model {
  declare id: string;
  declare usuarioId: string;
  declare clienteId: string;
  declare modalidad: 'credito';
  declare total: number;
  declare fecha: string;
  declare numeroCuotas: number;
  declare frecuencia: 'semanal' | 'quincenal' | 'mensual';
  declare estado: 'pagada' | 'abonada' | 'pendiente' | 'vencida' | 'anulada';
  declare revisar: boolean;
  declare codigoProvisional: string | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarVenta = (sequelize: Sequelize): typeof Venta => {
  Venta.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      clienteId: { type: DataTypes.UUID, allowNull: false, field: 'cliente_id' },
      modalidad: { type: DataTypes.STRING(7), allowNull: false },
      total: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      numeroCuotas: { type: DataTypes.SMALLINT, allowNull: false, field: 'numero_cuotas' },
      frecuencia: { type: DataTypes.STRING(10), allowNull: false },
      estado: { type: DataTypes.STRING(10), allowNull: false },
      revisar: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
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
