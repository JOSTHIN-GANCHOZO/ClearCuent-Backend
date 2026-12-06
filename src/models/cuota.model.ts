import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Cuota extends Model {
  declare id: string;
  declare usuarioId: string;
  declare ventaId: string;
  declare numero: number;
  declare fechaVencimiento: string;
  declare monto: number;
  declare montoPagado: number;
  declare estado: 'pendiente' | 'parcial' | 'pagada' | 'vencida';
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}
export const inicializarCuota = (sequelize: Sequelize): typeof Cuota => {
  Cuota.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      ventaId: { type: DataTypes.UUID, allowNull: false, field: 'venta_id' },
      numero: { type: DataTypes.SMALLINT, allowNull: false },
      fechaVencimiento: { type: DataTypes.DATEONLY, allowNull: false, field: 'fecha_vencimiento' },
      monto: { type: DataTypes.BIGINT, allowNull: false },
      montoPagado: {
        type: DataTypes.BIGINT,
        allowNull: false,
        defaultValue: 0,
        field: 'monto_pagado',
      },
      estado: { type: DataTypes.STRING(9), allowNull: false },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'cuotas',
      modelName: 'Cuota',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Cuota;
};
