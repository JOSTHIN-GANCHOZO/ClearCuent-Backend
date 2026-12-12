import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Recordatorio extends Model {
  declare id: string;
  declare usuarioId: string;
  declare cuotaId: string;
  declare fechaEnvio: Date;
  declare canal: 'push' | 'whatsapp';
  declare estado: 'pendiente' | 'enviado' | 'iniciado' | 'cancelado';
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

// RF-41/RF-42/RF-43: historial de recordatorios por cuota.
export const inicializarRecordatorio = (sequelize: Sequelize): typeof Recordatorio => {
  Recordatorio.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      cuotaId: { type: DataTypes.UUID, allowNull: false, field: 'cuota_id' },
      fechaEnvio: { type: DataTypes.DATE, allowNull: false, field: 'fecha_envio' },
      canal: { type: DataTypes.STRING(8), allowNull: false },
      estado: { type: DataTypes.STRING(10), allowNull: false },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'recordatorios',
      modelName: 'Recordatorio',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Recordatorio;
};
