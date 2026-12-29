import {
  DataTypes,
  Model,
  type InferAttributes,
  type InferCreationAttributes,
  type CreationOptional,
  type Sequelize,
} from 'sequelize';

export type EstadoControl =
  | 'movil_activo'
  | 'solicitud_web_pendiente'
  | 'cesion_en_curso'
  | 'web_activo'
  | 'devolucion_en_curso'
  | 'recuperacion_pendiente';

export type TitularControl = 'movil' | 'web' | 'ninguno';

export class ControlOperacion extends Model<
  InferAttributes<ControlOperacion>,
  InferCreationAttributes<ControlOperacion>
> {
  declare usuarioId: string;
  declare estado: CreationOptional<EstadoControl>;
  declare titular: CreationOptional<TitularControl>;
  declare version: CreationOptional<number>;
  declare dispositivoId: CreationOptional<string | null>;
  declare sesionWebId: CreationOptional<string | null>;
  declare solicitudId: CreationOptional<string | null>;
  declare puntoCorteCursor: CreationOptional<string | null>;
  declare motivoBloqueo: CreationOptional<string | null>;
  declare requiereConciliacion: CreationOptional<boolean>;
  declare movilCompatible: CreationOptional<boolean>;
  declare ultimaSyncCompletaEn: CreationOptional<Date | null>;
  declare creadoEn: CreationOptional<Date>;
  declare actualizadoEn: CreationOptional<Date>;
}

export const inicializarControlOperacion = (sequelize: Sequelize): typeof ControlOperacion => {
  ControlOperacion.init(
    {
      usuarioId: { type: DataTypes.UUID, primaryKey: true, allowNull: false, field: 'usuario_id' },
      estado: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'movil_activo' },
      titular: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'movil' },
      version: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 1 },
      dispositivoId: { type: DataTypes.UUID, allowNull: true, field: 'dispositivo_id' },
      sesionWebId: { type: DataTypes.UUID, allowNull: true, field: 'sesion_web_id' },
      solicitudId: { type: DataTypes.UUID, allowNull: true, field: 'solicitud_id' },
      puntoCorteCursor: { type: DataTypes.TEXT, allowNull: true, field: 'punto_corte_cursor' },
      motivoBloqueo: { type: DataTypes.STRING(64), allowNull: true, field: 'motivo_bloqueo' },
      requiereConciliacion: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        field: 'requiere_conciliacion',
      },
      movilCompatible: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
        field: 'movil_compatible',
      },
      ultimaSyncCompletaEn: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'ultima_sync_completa_en',
      },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'control_operaciones',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return ControlOperacion;
};
