import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface CodigoRecuperacionAtributos {
  id: string;
  usuarioId: string;
  hashCodigo: string;
  expiraEn: Date;
  usadoEn: Date | null;
  invalidadoEn: Date | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type CodigoRecuperacionCreacion = Optional<
  CodigoRecuperacionAtributos,
  'usadoEn' | 'invalidadoEn' | 'creadoEn' | 'actualizadoEn'
>;

export class CodigoRecuperacion extends Model<
  CodigoRecuperacionAtributos,
  CodigoRecuperacionCreacion
> {
  declare id: string;
  declare usuarioId: string;
  declare hashCodigo: string;
  declare expiraEn: Date;
  declare usadoEn: Date | null;
  declare invalidadoEn: Date | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarCodigoRecuperacion = (sequelize: Sequelize): typeof CodigoRecuperacion => {
  CodigoRecuperacion.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      hashCodigo: {
        type: DataTypes.TEXT,
        allowNull: false,
        unique: true,
        field: 'hash_codigo',
      },
      expiraEn: { type: DataTypes.DATE, allowNull: false, field: 'expira_en' },
      usadoEn: { type: DataTypes.DATE, allowNull: true, field: 'usado_en' },
      invalidadoEn: { type: DataTypes.DATE, allowNull: true, field: 'invalidado_en' },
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
      tableName: 'codigos_recuperacion',
      modelName: 'CodigoRecuperacion',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return CodigoRecuperacion;
};
