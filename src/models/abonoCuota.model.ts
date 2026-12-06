import { DataTypes, Model, type Sequelize } from 'sequelize';

export class AbonoCuota extends Model {
  declare id: string;
  declare usuarioId: string;
  declare ventaId: string;
  declare abonoId: string;
  declare cuotaId: string;
  declare montoAplicado: number;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarAbonoCuota = (sequelize: Sequelize): typeof AbonoCuota => {
  AbonoCuota.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      ventaId: { type: DataTypes.UUID, allowNull: false, field: 'venta_id' },
      abonoId: { type: DataTypes.UUID, allowNull: false, field: 'abono_id' },
      cuotaId: { type: DataTypes.UUID, allowNull: false, field: 'cuota_id' },
      montoAplicado: { type: DataTypes.BIGINT, allowNull: false, field: 'monto_aplicado' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'abonos_cuotas',
      modelName: 'AbonoCuota',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return AbonoCuota;
};
