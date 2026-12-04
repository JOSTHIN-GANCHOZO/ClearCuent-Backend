import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface CodigoRecuperacionAtributos {
  id: string;
  usuarioId: string;
  hashCodigo: string;
  intentosFallidos: number;
  expiraEn: Date;
  usadoEn: Date | null;
  hashComprobante: string | null;
  expiraComprobanteEn: Date | null;
  comprobanteUsadoEn: Date | null;
  invalidadoEn: Date | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type CodigoRecuperacionCreacion = Optional<
  CodigoRecuperacionAtributos,
  | 'intentosFallidos'
  | 'usadoEn'
  | 'hashComprobante'
  | 'expiraComprobanteEn'
  | 'comprobanteUsadoEn'
  | 'invalidadoEn'
  | 'creadoEn'
  | 'actualizadoEn'
>;

export class CodigoRecuperacion extends Model<
  CodigoRecuperacionAtributos,
  CodigoRecuperacionCreacion
> {
  declare id: string;
  declare usuarioId: string;
  declare hashCodigo: string;
  declare intentosFallidos: number;
  declare expiraEn: Date;
  declare usadoEn: Date | null;
  declare hashComprobante: string | null;
  declare expiraComprobanteEn: Date | null;
  declare comprobanteUsadoEn: Date | null;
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
      // RF-03 CA4: el quinto intento fallido deja el código inutilizable.
      intentosFallidos: {
        type: DataTypes.SMALLINT,
        allowNull: false,
        defaultValue: 0,
        field: 'intentos_fallidos',
      },
      expiraEn: { type: DataTypes.DATE, allowNull: false, field: 'expira_en' },
      usadoEn: { type: DataTypes.DATE, allowNull: true, field: 'usado_en' },
      // RF-03 CA2: el comprobante legible nunca se persiste.
      hashComprobante: {
        type: DataTypes.TEXT,
        allowNull: true,
        unique: true,
        field: 'hash_comprobante',
      },
      expiraComprobanteEn: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'expira_comprobante_en',
      },
      comprobanteUsadoEn: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'comprobante_usado_en',
      },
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
