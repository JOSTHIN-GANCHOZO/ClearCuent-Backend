import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type Sequelize,
} from 'sequelize';

export class AdminDesafio2fa extends Model<
  InferAttributes<AdminDesafio2fa>,
  InferCreationAttributes<AdminDesafio2fa>
> {
  declare id: string;
  declare usuarioId: string;
  declare hashDesafio: string;
  declare tipo: 'configurar' | 'verificar';
  declare expiraEn: Date;
  declare usadoEn: CreationOptional<Date | null>;
  declare creadoEn: CreationOptional<Date>;
}

export const inicializarAdminDesafio2fa = (sequelize: Sequelize): typeof AdminDesafio2fa => {
  AdminDesafio2fa.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      hashDesafio: { type: DataTypes.STRING(128), allowNull: false, field: 'hash_desafio' },
      tipo: { type: DataTypes.STRING(24), allowNull: false },
      expiraEn: { type: DataTypes.DATE, allowNull: false, field: 'expira_en' },
      usadoEn: { type: DataTypes.DATE, allowNull: true, field: 'usado_en' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'creado_en' },
    },
    {
      sequelize,
      tableName: 'admin_desafios_2fa',
      modelName: 'AdminDesafio2fa',
      timestamps: false,
    },
  );
  return AdminDesafio2fa;
};
