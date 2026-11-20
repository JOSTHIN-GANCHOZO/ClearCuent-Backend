import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface SesionAtributos {
  id: string;
  usuarioId: string;
  dispositivoId: string;
  hashTokenRenovacion: string;
  expiraEn: Date;
  revocadaEn: Date | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type SesionCreacion = Optional<SesionAtributos, 'revocadaEn' | 'creadoEn' | 'actualizadoEn'>;

export class Sesion extends Model<SesionAtributos, SesionCreacion> {
  declare id: string;
  declare usuarioId: string;
  declare dispositivoId: string;
  declare hashTokenRenovacion: string;
  declare expiraEn: Date;
  declare revocadaEn: Date | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarSesion = (sequelize: Sequelize): typeof Sesion => {
  Sesion.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      dispositivoId: { type: DataTypes.UUID, allowNull: false, field: 'dispositivo_id' },
      hashTokenRenovacion: {
        type: DataTypes.TEXT,
        allowNull: false,
        unique: true,
        field: 'hash_token_renovacion',
      },
      expiraEn: { type: DataTypes.DATE, allowNull: false, field: 'expira_en' },
      revocadaEn: { type: DataTypes.DATE, allowNull: true, field: 'revocada_en' },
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
      tableName: 'sesiones',
      modelName: 'Sesion',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Sesion;
};
