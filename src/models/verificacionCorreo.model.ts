import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface VerificacionCorreoAtributos {
  id: string;
  correoHmac: string;
  hashCodigo: string;
  hashComprobante: string | null;
  intentosFallidos: number;
  expiraCodigoEn: Date;
  verificadoEn: Date | null;
  expiraComprobanteEn: Date | null;
  usadoEn: Date | null;
  invalidadoEn: Date | null;
  usuarioId: string | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type VerificacionCorreoCreacion = Optional<
  VerificacionCorreoAtributos,
  | 'hashComprobante'
  | 'intentosFallidos'
  | 'verificadoEn'
  | 'expiraComprobanteEn'
  | 'usadoEn'
  | 'invalidadoEn'
  | 'usuarioId'
  | 'creadoEn'
  | 'actualizadoEn'
>;

export class VerificacionCorreo extends Model<
  VerificacionCorreoAtributos,
  VerificacionCorreoCreacion
> {
  declare id: string;
  declare correoHmac: string;
  declare hashCodigo: string;
  declare hashComprobante: string | null;
  declare intentosFallidos: number;
  declare expiraCodigoEn: Date;
  declare verificadoEn: Date | null;
  declare expiraComprobanteEn: Date | null;
  declare usadoEn: Date | null;
  declare invalidadoEn: Date | null;
  declare usuarioId: string | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarVerificacionCorreo = (
  sequelize: Sequelize,
): typeof VerificacionCorreo => {
  VerificacionCorreo.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      correoHmac: { type: DataTypes.TEXT, allowNull: false, unique: true, field: 'correo_hmac' },
      hashCodigo: { type: DataTypes.TEXT, allowNull: false, unique: true, field: 'hash_codigo' },
      hashComprobante: {
        type: DataTypes.TEXT,
        allowNull: true,
        unique: true,
        field: 'hash_comprobante',
      },
      intentosFallidos: {
        type: DataTypes.SMALLINT,
        allowNull: false,
        defaultValue: 0,
        field: 'intentos_fallidos',
      },
      expiraCodigoEn: { type: DataTypes.DATE, allowNull: false, field: 'expira_codigo_en' },
      verificadoEn: { type: DataTypes.DATE, allowNull: true, field: 'verificado_en' },
      expiraComprobanteEn: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'expira_comprobante_en',
      },
      usadoEn: { type: DataTypes.DATE, allowNull: true, field: 'usado_en' },
      invalidadoEn: { type: DataTypes.DATE, allowNull: true, field: 'invalidado_en' },
      usuarioId: { type: DataTypes.UUID, allowNull: true, unique: true, field: 'usuario_id' },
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
      tableName: 'verificaciones_correo',
      modelName: 'VerificacionCorreo',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return VerificacionCorreo;
};
