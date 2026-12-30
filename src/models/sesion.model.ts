import { randomUUID } from 'node:crypto';

import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface SesionAtributos {
  id: string;
  familiaId: string;
  usuarioId: string;
  dispositivoId: string;
  hashTokenRenovacion: string;
  hashTokenAnterior: string | null;
  rotadoEn: Date | null;
  reutilizadoDetectadoEn: Date | null;
  ultimoUsoEn: Date | null;
  expiraEn: Date;
  revocadaEn: Date | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type SesionCreacion = Optional<
  SesionAtributos,
  | 'familiaId'
  | 'hashTokenAnterior'
  | 'rotadoEn'
  | 'reutilizadoDetectadoEn'
  | 'ultimoUsoEn'
  | 'revocadaEn'
  | 'creadoEn'
  | 'actualizadoEn'
>;

export class Sesion extends Model<SesionAtributos, SesionCreacion> {
  declare id: string;
  declare familiaId: string;
  declare usuarioId: string;
  declare dispositivoId: string;
  declare hashTokenRenovacion: string;
  declare hashTokenAnterior: string | null;
  declare rotadoEn: Date | null;
  declare reutilizadoDetectadoEn: Date | null;
  declare ultimoUsoEn: Date | null;
  declare expiraEn: Date;
  declare revocadaEn: Date | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarSesion = (sequelize: Sequelize): typeof Sesion => {
  Sesion.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      familiaId: { type: DataTypes.UUID, allowNull: false, field: 'familia_id' },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      dispositivoId: { type: DataTypes.UUID, allowNull: false, field: 'dispositivo_id' },
      hashTokenRenovacion: {
        type: DataTypes.TEXT,
        allowNull: false,
        unique: true,
        field: 'hash_token_renovacion',
      },
      hashTokenAnterior: {
        type: DataTypes.TEXT,
        allowNull: true,
        field: 'hash_token_anterior',
      },
      rotadoEn: { type: DataTypes.DATE, allowNull: true, field: 'rotado_en' },
      reutilizadoDetectadoEn: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'reutilizado_detectado_en',
      },
      ultimoUsoEn: { type: DataTypes.DATE, allowNull: true, field: 'ultimo_uso_en' },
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
      hooks: {
        beforeValidate: (sesion: Sesion) => {
          if (!sesion.familiaId) {
            sesion.familiaId = sesion.id || randomUUID();
          }
        },
      },
    },
  );
  return Sesion;
};
