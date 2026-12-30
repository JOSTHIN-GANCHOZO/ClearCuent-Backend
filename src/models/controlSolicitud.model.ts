import {
  DataTypes,
  Model,
  type InferAttributes,
  type InferCreationAttributes,
  type CreationOptional,
  type Sequelize,
} from 'sequelize';

export type TipoControlSolicitud =
  | 'movil_a_web'
  | 'web_a_movil'
  | 'recuperacion_web'
  | 'conciliacion_movil';

export type EstadoControlSolicitud =
  | 'pendiente'
  | 'aceptada'
  | 'rechazada'
  | 'cancelada'
  | 'confirmada';

export class ControlSolicitud extends Model<
  InferAttributes<ControlSolicitud>,
  InferCreationAttributes<ControlSolicitud>
> {
  declare id: string;
  declare usuarioId: string;
  declare tipo: TipoControlSolicitud;
  declare estado: EstadoControlSolicitud;
  declare sesionWebId: CreationOptional<string | null>;
  declare dispositivoId: CreationOptional<string | null>;
  declare payloadHash: string;
  declare versionResultante: CreationOptional<number | null>;
  declare respuestaJson: CreationOptional<Record<string, unknown> | null>;
  declare creadoEn: CreationOptional<Date>;
  declare actualizadoEn: CreationOptional<Date>;
}

export const inicializarControlSolicitud = (sequelize: Sequelize): typeof ControlSolicitud => {
  ControlSolicitud.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      tipo: { type: DataTypes.STRING(32), allowNull: false },
      estado: { type: DataTypes.STRING(24), allowNull: false },
      sesionWebId: { type: DataTypes.UUID, allowNull: true, field: 'sesion_web_id' },
      dispositivoId: { type: DataTypes.UUID, allowNull: true, field: 'dispositivo_id' },
      payloadHash: { type: DataTypes.STRING(64), allowNull: false, field: 'payload_hash' },
      versionResultante: {
        type: DataTypes.BIGINT,
        allowNull: true,
        field: 'version_resultante',
      },
      respuestaJson: { type: DataTypes.JSONB, allowNull: true, field: 'respuesta_json' },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'control_solicitudes',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return ControlSolicitud;
};
