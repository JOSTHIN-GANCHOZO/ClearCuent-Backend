import { DataTypes, Model, type Sequelize } from 'sequelize';

export class Abono extends Model {
  declare id: string;
  declare usuarioId: string;
  declare ventaId: string;
  declare monto: number;
  declare fecha: string;
  declare metodoPago: 'efectivo' | 'transferencia';
  declare referencia: string | null;
  declare tipo: 'contado' | 'pago_inicial' | 'abono';
  declare revisar: boolean;
  declare codigoComprobante: string | null;
  declare codigoProvisional: string | null;
  declare comprobanteImagenUrl: string | null;
  declare comprobanteImagenClave: string | null;
  declare estado: 'vigente' | 'anulado';
  declare motivoAnulacion: string | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}
export const inicializarAbono = (sequelize: Sequelize): typeof Abono => {
  Abono.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      ventaId: { type: DataTypes.UUID, allowNull: false, field: 'venta_id' },
      monto: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      metodoPago: { type: DataTypes.STRING(13), allowNull: false, field: 'metodo_pago' },
      referencia: { type: DataTypes.STRING(120), allowNull: true },
      tipo: { type: DataTypes.STRING(12), allowNull: false },
      revisar: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      estado: { type: DataTypes.STRING(7), allowNull: false, defaultValue: 'vigente' },
      codigoComprobante: {
        type: DataTypes.STRING(6),
        allowNull: true,
        field: 'codigo_comprobante',
      },
      codigoProvisional: {
        type: DataTypes.STRING(8),
        allowNull: true,
        field: 'codigo_provisional',
      },
      comprobanteImagenUrl: {
        type: DataTypes.TEXT,
        allowNull: true,
        field: 'comprobante_imagen_url',
      },
      comprobanteImagenClave: {
        type: DataTypes.STRING(255),
        allowNull: true,
        field: 'comprobante_imagen_clave',
      },
      motivoAnulacion: { type: DataTypes.STRING(500), allowNull: true, field: 'motivo_anulacion' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'abonos',
      modelName: 'Abono',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Abono;
};
