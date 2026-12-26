import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Producto extends Model {
  declare id: string;
  declare usuarioId: string;
  declare codigo: string | null;
  declare nombre: string;
  declare precio: number;
  declare precioCosto: number | null;
  declare categoria: string | null;
  declare activo: boolean;
  declare stock: number | null;
  declare stockMinimo: number | null;
  declare imagenClave: string | null;
  declare imagenUrl: string | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

// RF-36 a RF-39: modelo Sequelize para catálogo de productos y servicios con imagen R2.
export const inicializarProducto = (sequelize: Sequelize): typeof Producto => {
  Producto.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      codigo: { type: DataTypes.STRING(60), allowNull: true },
      nombre: { type: DataTypes.STRING(120), allowNull: false },
      precio: { type: DataTypes.BIGINT, allowNull: false },
      precioCosto: { type: DataTypes.BIGINT, allowNull: true, field: 'precio_costo' },
      categoria: { type: DataTypes.STRING(80), allowNull: true },
      activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      stock: { type: DataTypes.INTEGER, allowNull: true },
      stockMinimo: { type: DataTypes.INTEGER, allowNull: true, field: 'stock_minimo' },
      imagenClave: { type: DataTypes.STRING(255), allowNull: true, field: 'imagen_clave' },
      imagenUrl: { type: DataTypes.TEXT, allowNull: true, field: 'imagen_url' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'productos',
      modelName: 'Producto',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Producto;
};
