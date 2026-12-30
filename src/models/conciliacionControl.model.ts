import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type Sequelize,
} from 'sequelize';

export class ConciliacionControl extends Model<
  InferAttributes<ConciliacionControl>,
  InferCreationAttributes<ConciliacionControl>
> {
  declare id: string;
  declare usuarioId: string;
  declare solicitudId: string;
  declare sesionWebId: string;
  declare dispositivoRevocadoId: CreationOptional<string | null>;
  declare motivo: string;
  declare estado: CreationOptional<'abierta' | 'cerrada'>;
  declare tipoCierre: CreationOptional<'telefono_recuperado' | 'telefono_irrecuperable' | null>;
  declare fundamentoCierre: CreationOptional<string | null>;
  declare versionAnterior: number;
  declare versionNueva: number;
  declare ultimoSaldoConfirmadoEn: CreationOptional<Date | null>;
  declare creadoEn: CreationOptional<Date>;
  declare cerradoEn: CreationOptional<Date | null>;
  declare reabiertoEn: CreationOptional<Date | null>;
  declare actualizadoEn: CreationOptional<Date>;
}

export const inicializarConciliacionControl = (sequelize: Sequelize): typeof ConciliacionControl => {
  ConciliacionControl.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      solicitudId: { type: DataTypes.UUID, allowNull: false, field: 'solicitud_id' },
      sesionWebId: { type: DataTypes.UUID, allowNull: false, field: 'sesion_web_id' },
      dispositivoRevocadoId: { type: DataTypes.UUID, allowNull: true, field: 'dispositivo_revocado_id' },
      motivo: { type: DataTypes.STRING(64), allowNull: false },
      estado: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'abierta' },
      tipoCierre: { type: DataTypes.STRING(32), allowNull: true, field: 'tipo_cierre' },
      fundamentoCierre: { type: DataTypes.TEXT, allowNull: true, field: 'fundamento_cierre' },
      versionAnterior: { type: DataTypes.BIGINT, allowNull: false, field: 'version_anterior' },
      versionNueva: { type: DataTypes.BIGINT, allowNull: false, field: 'version_nueva' },
      ultimoSaldoConfirmadoEn: { type: DataTypes.DATE, allowNull: true, field: 'ultimo_saldo_confirmado_en' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'creado_en' },
      cerradoEn: { type: DataTypes.DATE, allowNull: true, field: 'cerrado_en' },
      reabiertoEn: { type: DataTypes.DATE, allowNull: true, field: 'reabierto_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'conciliaciones_control',
      modelName: 'ConciliacionControl',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return ConciliacionControl;
};
