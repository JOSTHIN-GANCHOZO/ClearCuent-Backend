import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type Sequelize,
} from 'sequelize';

export class AdminCodigoRecuperacion extends Model<
  InferAttributes<AdminCodigoRecuperacion>,
  InferCreationAttributes<AdminCodigoRecuperacion>
> {
  declare id: string;
  declare usuarioId: string;
  declare hashCodigo: string;
  declare usadoEn: CreationOptional<Date | null>;
  declare creadoEn: CreationOptional<Date>;
}

export const inicializarAdminCodigoRecuperacion = (
  sequelize: Sequelize,
): typeof AdminCodigoRecuperacion => {
  AdminCodigoRecuperacion.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      hashCodigo: { type: DataTypes.STRING(128), allowNull: false, field: 'hash_codigo' },
      usadoEn: { type: DataTypes.DATE, allowNull: true, field: 'usado_en' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'creado_en' },
    },
    {
      sequelize,
      tableName: 'admin_codigos_recuperacion',
      modelName: 'AdminCodigoRecuperacion',
      timestamps: false,
    },
  );
  return AdminCodigoRecuperacion;
};
