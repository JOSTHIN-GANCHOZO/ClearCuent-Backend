import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type Sequelize,
} from 'sequelize';

export class AuditoriaEvento extends Model<
  InferAttributes<AuditoriaEvento>,
  InferCreationAttributes<AuditoriaEvento>
> {
  declare id: string;
  declare actorId: CreationOptional<string | null>;
  declare actorRol: 'ADMIN' | 'MERCHANT' | 'SISTEMA';
  declare accion: string;
  declare entidad: string;
  declare entidadId: CreationOptional<string | null>;
  declare resultado: 'exito' | 'fallo' | 'bloqueado';
  declare motivo: CreationOptional<string | null>;
  declare correlacionId: CreationOptional<string | null>;
  declare metadatosJson: CreationOptional<Record<string, unknown>>;
  declare creadoEn: CreationOptional<Date>;
}

export const inicializarAuditoriaEvento = (sequelize: Sequelize): typeof AuditoriaEvento => {
  AuditoriaEvento.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      actorId: { type: DataTypes.UUID, allowNull: true, field: 'actor_id' },
      actorRol: { type: DataTypes.STRING(16), allowNull: false, field: 'actor_rol' },
      accion: { type: DataTypes.STRING(64), allowNull: false },
      entidad: { type: DataTypes.STRING(48), allowNull: false },
      entidadId: { type: DataTypes.STRING(64), allowNull: true, field: 'entidad_id' },
      resultado: { type: DataTypes.STRING(24), allowNull: false },
      motivo: { type: DataTypes.TEXT, allowNull: true },
      correlacionId: { type: DataTypes.STRING(64), allowNull: true, field: 'correlacion_id' },
      metadatosJson: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: {},
        field: 'metadatos_json',
      },
      creadoEn: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'creado_en' },
    },
    {
      sequelize,
      tableName: 'auditoria_eventos',
      modelName: 'AuditoriaEvento',
      timestamps: false,
    },
  );
  return AuditoriaEvento;
};
