import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface DispositivoAtributos {
  id: string;
  usuarioId: string;
  tokenExpo: string | null;
  revocadoEn: Date | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type DispositivoCreacion = Optional<
  DispositivoAtributos,
  'tokenExpo' | 'revocadoEn' | 'creadoEn' | 'actualizadoEn'
>;

export class Dispositivo extends Model<DispositivoAtributos, DispositivoCreacion> {
  declare id: string;
  declare usuarioId: string;
  declare tokenExpo: string | null;
  declare revocadoEn: Date | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarDispositivo = (sequelize: Sequelize): typeof Dispositivo => {
  Dispositivo.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      tokenExpo: { type: DataTypes.TEXT, allowNull: true, unique: true, field: 'token_expo' },
      revocadoEn: { type: DataTypes.DATE, allowNull: true, field: 'revocado_en' },
      creadoEn: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
        field: 'creado_en',
      },
      actualizadoEn: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
        field: 'actualizado_en',
      },
    },
    {
      sequelize,
      tableName: 'dispositivos',
      modelName: 'Dispositivo',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Dispositivo;
};
