import { DataTypes, Model, type Sequelize } from 'sequelize';

export class ConfigRecordatorio extends Model {
  declare id: string;
  declare usuarioId: string;
  declare diasAntes: number;
  declare avisoDiaVencimiento: boolean;
  declare frecuenciaMora: number;
  declare maxRecordatorios: number;
  declare horaEnvio: string;
  declare plantillaMensaje: string;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

// RF-40: configuración de recordatorios por cuenta (esquema-sync-v1.md).
export const inicializarConfigRecordatorio = (
  sequelize: Sequelize,
): typeof ConfigRecordatorio => {
  ConfigRecordatorio.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, unique: true, field: 'usuario_id' },
      diasAntes: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 3, field: 'dias_antes' },
      avisoDiaVencimiento: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
        field: 'aviso_dia_vencimiento',
      },
      frecuenciaMora: {
        type: DataTypes.SMALLINT,
        allowNull: false,
        defaultValue: 3,
        field: 'frecuencia_mora',
      },
      maxRecordatorios: {
        type: DataTypes.SMALLINT,
        allowNull: false,
        defaultValue: 5,
        field: 'max_recordatorios',
      },
      horaEnvio: { type: DataTypes.TIME, allowNull: false, defaultValue: '09:00:00', field: 'hora_envio' },
      plantillaMensaje: {
        type: DataTypes.STRING(2000),
        allowNull: false,
        field: 'plantilla_mensaje',
      },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'config_recordatorios',
      modelName: 'ConfigRecordatorio',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return ConfigRecordatorio;
};
