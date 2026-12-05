import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Abono extends Model {}
export const inicializarAbono = (sequelize: Sequelize): typeof Abono => {
  Abono.init({
    id: { type: DataTypes.UUID, primaryKey: true }, usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
    ventaId: { type: DataTypes.UUID, allowNull: false, field: 'venta_id' }, monto: { type: DataTypes.BIGINT, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false }, metodoPago: { type: DataTypes.STRING(13), allowNull: false, field: 'metodo_pago' },
    referencia: { type: DataTypes.STRING(120), allowNull: true }, tipo: { type: DataTypes.STRING(12), allowNull: false },
    revisar: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, estado: { type: DataTypes.STRING(7), allowNull: false, defaultValue: 'vigente' },
    creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' }, actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
  }, { sequelize, tableName: 'abonos', modelName: 'Abono', timestamps: true, createdAt: 'creadoEn', updatedAt: 'actualizadoEn' });
  return Abono;
};
