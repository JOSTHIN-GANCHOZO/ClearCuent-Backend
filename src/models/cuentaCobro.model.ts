import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface CuentaCobroAtributos {
  id: string;
  usuarioId: string;
  posicion: number;
  banco: string;
  tipoCuenta: string;
  numeroCuenta: string;
  titular: string;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type CuentaCobroCreacion = Optional<CuentaCobroAtributos, 'creadoEn' | 'actualizadoEn'>;

export class CuentaCobro extends Model<CuentaCobroAtributos, CuentaCobroCreacion> {
  declare id: string;
  declare usuarioId: string;
  declare posicion: number;
  declare banco: string;
  declare tipoCuenta: string;
  declare numeroCuenta: string;
  declare titular: string;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarCuentaCobro = (sequelize: Sequelize): typeof CuentaCobro => {
  CuentaCobro.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      posicion: { type: DataTypes.SMALLINT, allowNull: false },
      banco: { type: DataTypes.STRING(120), allowNull: false },
      tipoCuenta: {
        type: DataTypes.STRING(50),
        allowNull: false,
        field: 'tipo_cuenta',
      },
      numeroCuenta: {
        type: DataTypes.STRING(80),
        allowNull: false,
        field: 'numero_cuenta',
      },
      titular: { type: DataTypes.STRING(160), allowNull: false },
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
      tableName: 'cuentas_cobro',
      modelName: 'CuentaCobro',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return CuentaCobro;
};
