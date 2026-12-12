import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Egreso extends Model {
  declare id: string;
  declare usuarioId: string;
  declare tipo: 'gasto' | 'inversion';
  declare concepto: string;
  declare monto: number;
  declare fecha: string;
  declare estado: 'vigente' | 'anulado';
  declare motivoAnulacion: string | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

// RF-28 a RF-31: modelo Sequelize para gastos e inversiones (esquema-sync-v1.md).
export const inicializarEgreso = (sequelize: Sequelize): typeof Egreso => {
  Egreso.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      tipo: { type: DataTypes.STRING(9), allowNull: false },
      concepto: { type: DataTypes.STRING(160), allowNull: false },
      monto: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      estado: { type: DataTypes.STRING(7), allowNull: false, defaultValue: 'vigente' },
      motivoAnulacion: { type: DataTypes.STRING(500), allowNull: true, field: 'motivo_anulacion' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'egresos',
      modelName: 'Egreso',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Egreso;
};
