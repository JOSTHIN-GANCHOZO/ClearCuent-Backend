import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
  type Sequelize,
} from 'sequelize';

export class ConciliacionMovimiento extends Model<
  InferAttributes<ConciliacionMovimiento>,
  InferCreationAttributes<ConciliacionMovimiento>
> {
  declare id: string;
  declare conciliacionId: string;
  declare usuarioId: string;
  declare origen: 'telefono_recuperado' | 'evidencia_manual';
  declare idOperacionOrigen: CreationOptional<string | null>;
  declare tipo: string;
  declare ventaId: CreationOptional<string | null>;
  declare clienteId: CreationOptional<string | null>;
  declare monto: number;
  declare fechaNegocio: string;
  declare metodoPago: CreationOptional<string | null>;
  declare clasificacion: 'confirmado' | 'ausente' | 'ambiguo' | 'contradictorio';
  declare decision: CreationOptional<'pendiente' | 'enlazado_existente' | 'registrado_nuevo' | 'descartado'>;
  declare abonoRelacionadoId: CreationOptional<string | null>;
  declare nota: CreationOptional<string | null>;
  declare datosJson: CreationOptional<Record<string, unknown>>;
  declare creadoEn: CreationOptional<Date>;
  declare resueltoEn: CreationOptional<Date | null>;
}

export const inicializarConciliacionMovimiento = (sequelize: Sequelize): typeof ConciliacionMovimiento => {
  ConciliacionMovimiento.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      conciliacionId: { type: DataTypes.UUID, allowNull: false, field: 'conciliacion_id' },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      origen: { type: DataTypes.STRING(24), allowNull: false },
      idOperacionOrigen: { type: DataTypes.UUID, allowNull: true, field: 'id_operacion_origen' },
      tipo: { type: DataTypes.STRING(32), allowNull: false },
      ventaId: { type: DataTypes.UUID, allowNull: true, field: 'venta_id' },
      clienteId: { type: DataTypes.UUID, allowNull: true, field: 'cliente_id' },
      monto: { type: DataTypes.BIGINT, allowNull: false },
      fechaNegocio: { type: DataTypes.STRING(10), allowNull: false, field: 'fecha_negocio' },
      metodoPago: { type: DataTypes.STRING(16), allowNull: true, field: 'metodo_pago' },
      clasificacion: { type: DataTypes.STRING(24), allowNull: false },
      decision: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'pendiente' },
      abonoRelacionadoId: { type: DataTypes.UUID, allowNull: true, field: 'abono_relacionado_id' },
      nota: { type: DataTypes.TEXT, allowNull: true },
      datosJson: { type: DataTypes.JSONB, allowNull: false, defaultValue: {}, field: 'datos_json' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'creado_en' },
      resueltoEn: { type: DataTypes.DATE, allowNull: true, field: 'resuelto_en' },
    },
    {
      sequelize,
      tableName: 'conciliacion_movimientos',
      modelName: 'ConciliacionMovimiento',
      timestamps: false,
    },
  );
  return ConciliacionMovimiento;
};
