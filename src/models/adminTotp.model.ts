import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type Sequelize,
} from 'sequelize';

export class AdminTotp extends Model<
  InferAttributes<AdminTotp>,
  InferCreationAttributes<AdminTotp>
> {
  declare usuarioId: string;
  declare secretoCifrado: string;
  declare habilitado: CreationOptional<boolean>;
  declare confirmadoEn: CreationOptional<Date | null>;
  declare ultimoPasoUsado: CreationOptional<number | null>;
  declare intentosFallidos: CreationOptional<number>;
  declare bloqueadoHasta: CreationOptional<Date | null>;
  declare creadoEn: CreationOptional<Date>;
  declare actualizadoEn: CreationOptional<Date>;
}

export const inicializarAdminTotp = (sequelize: Sequelize): typeof AdminTotp => {
  AdminTotp.init(
    {
      usuarioId: { type: DataTypes.UUID, primaryKey: true, allowNull: false, field: 'usuario_id' },
      secretoCifrado: { type: DataTypes.TEXT, allowNull: false, field: 'secreto_cifrado' },
      habilitado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      confirmadoEn: { type: DataTypes.DATE, allowNull: true, field: 'confirmado_en' },
      ultimoPasoUsado: { type: DataTypes.BIGINT, allowNull: true, field: 'ultimo_paso_usado' },
      intentosFallidos: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'intentos_fallidos',
      },
      bloqueadoHasta: { type: DataTypes.DATE, allowNull: true, field: 'bloqueado_hasta' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'creado_en' },
      actualizadoEn: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
        field: 'actualizado_en',
      },
    },
    {
      sequelize,
      tableName: 'admin_totp',
      modelName: 'AdminTotp',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return AdminTotp;
};
