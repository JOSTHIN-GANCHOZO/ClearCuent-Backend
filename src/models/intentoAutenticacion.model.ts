import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface IntentoAutenticacionAtributos {
  id: string;
  correo: string;
  intentosFallidos: number;
  bloqueadoHasta: Date | null;
  ultimoIntentoEn: Date;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type IntentoAutenticacionCreacion = Optional<
  IntentoAutenticacionAtributos,
  'intentosFallidos' | 'bloqueadoHasta' | 'creadoEn' | 'actualizadoEn'
>;

export class IntentoAutenticacion extends Model<
  IntentoAutenticacionAtributos,
  IntentoAutenticacionCreacion
> {
  declare id: string;
  declare correo: string;
  declare intentosFallidos: number;
  declare bloqueadoHasta: Date | null;
  declare ultimoIntentoEn: Date;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarIntentoAutenticacion = (
  sequelize: Sequelize,
): typeof IntentoAutenticacion => {
  IntentoAutenticacion.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      correo: { type: DataTypes.STRING(254), allowNull: false, unique: true },
      intentosFallidos: {
        type: DataTypes.SMALLINT,
        allowNull: false,
        defaultValue: 0,
        field: 'intentos_fallidos',
      },
      bloqueadoHasta: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'bloqueado_hasta',
      },
      ultimoIntentoEn: {
        type: DataTypes.DATE,
        allowNull: false,
        field: 'ultimo_intento_en',
      },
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
      tableName: 'intentos_autenticacion',
      modelName: 'IntentoAutenticacion',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return IntentoAutenticacion;
};
