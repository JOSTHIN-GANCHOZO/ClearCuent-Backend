import { DataTypes, Model, type Sequelize } from 'sequelize';

export class VentaItem extends Model {
  declare id: string;
  declare usuarioId: string;
  declare ventaId: string;
  declare productoId: string | null;
  declare concepto: string;
  declare cantidad: number;
  declare precioUnitario: number;
  declare stockDescontado: number | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}
export const inicializarVentaItem = (sequelize: Sequelize): typeof VentaItem => {
  VentaItem.init({
    id: { type: DataTypes.UUID, primaryKey: true },
    usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
    ventaId: { type: DataTypes.UUID, allowNull: false, field: 'venta_id' },
    productoId: { type: DataTypes.UUID, allowNull: true, field: 'producto_id' },
    concepto: { type: DataTypes.STRING(160), allowNull: false },
    cantidad: { type: DataTypes.INTEGER, allowNull: false },
    precioUnitario: { type: DataTypes.BIGINT, allowNull: false, field: 'precio_unitario' },
    stockDescontado: { type: DataTypes.INTEGER, allowNull: true, field: 'stock_descontado' },
    creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
    actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
  }, { sequelize, tableName: 'venta_items', modelName: 'VentaItem', timestamps: true, createdAt: 'creadoEn', updatedAt: 'actualizadoEn' });
  return VentaItem;
};
