import { DataTypes, Model, type Sequelize } from 'sequelize';

export class SesionWeb extends Model {
  declare id: string;
  declare usuarioId: string;
  declare rol: 'ADMIN' | 'MERCHANT';
  declare hashVerificador: string;
  declare hashCsrf: string;
  declare creadoEn: Date;
  declare expiraEn: Date;
  declare revocadoEn: Date | null;
  declare motivoRevocacion: string | null;
}

export const inicializarSesionWeb = (sequelize: Sequelize): typeof SesionWeb => {
  SesionWeb.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      rol: { type: DataTypes.STRING(16), allowNull: false },
      hashVerificador: {
        type: DataTypes.CHAR(64),
        allowNull: false,
        unique: true,
        field: 'hash_verificador',
      },
      hashCsrf: { type: DataTypes.CHAR(64), allowNull: false, field: 'hash_csrf' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      expiraEn: { type: DataTypes.DATE, allowNull: false, field: 'expira_en' },
      revocadoEn: { type: DataTypes.DATE, allowNull: true, field: 'revocado_en' },
      motivoRevocacion: { type: DataTypes.STRING(32), allowNull: true, field: 'motivo_revocacion' },
    },
    {
      sequelize,
      tableName: 'sesiones_web',
      modelName: 'SesionWeb',
      timestamps: false,
    },
  );
  return SesionWeb;
};
