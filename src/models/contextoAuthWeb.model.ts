import { DataTypes, Model, type Sequelize } from 'sequelize';

export class ContextoAuthWeb extends Model {
  declare id: string;
  declare hashVerificador: string;
  declare hashCsrf: string;
  declare creadoEn: Date;
  declare expiraEn: Date;
  declare consumidoEn: Date | null;
}

export const inicializarContextoAuthWeb = (sequelize: Sequelize): typeof ContextoAuthWeb => {
  ContextoAuthWeb.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      hashVerificador: {
        type: DataTypes.CHAR(64),
        allowNull: false,
        unique: true,
        field: 'hash_verificador',
      },
      hashCsrf: {
        type: DataTypes.CHAR(64),
        allowNull: false,
        unique: true,
        field: 'hash_csrf',
      },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      expiraEn: { type: DataTypes.DATE, allowNull: false, field: 'expira_en' },
      consumidoEn: { type: DataTypes.DATE, allowNull: true, field: 'consumido_en' },
    },
    {
      sequelize,
      tableName: 'contextos_auth_web',
      modelName: 'ContextoAuthWeb',
      timestamps: false,
    },
  );
  return ContextoAuthWeb;
};
