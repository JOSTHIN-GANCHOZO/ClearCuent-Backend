import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export interface OperacionSyncAtributos {
  idOperacion: string;
  usuarioId: string;
  dispositivoId: string;
  tipo: string;
  entidadId: string;
  fechaRecibida: Date;
  resultado: 'aceptada' | 'rechazada';
  respuesta: object;
  payloadHash: string;
}

export type OperacionSyncCreacion = Optional<OperacionSyncAtributos, 'fechaRecibida'>;

export class OperacionSync extends Model<OperacionSyncAtributos, OperacionSyncCreacion> {
  declare idOperacion: string;
  declare usuarioId: string;
  declare dispositivoId: string;
  declare tipo: string;
  declare entidadId: string;
  declare fechaRecibida: Date;
  declare resultado: 'aceptada' | 'rechazada';
  declare respuesta: object;
  declare payloadHash: string;
}

export const inicializarOperacionSync = (sequelize: Sequelize): typeof OperacionSync => {
  OperacionSync.init(
    {
      idOperacion: { type: DataTypes.UUID, allowNull: false, primaryKey: true, field: 'id_operacion' },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      dispositivoId: { type: DataTypes.UUID, allowNull: false, field: 'dispositivo_id' },
      tipo: { type: DataTypes.STRING(32), allowNull: false },
      entidadId: { type: DataTypes.UUID, allowNull: false, field: 'entidad_id' },
      fechaRecibida: { type: DataTypes.DATE, allowNull: false, field: 'fecha_recibida' },
      resultado: { type: DataTypes.STRING(9), allowNull: false },
      respuesta: { type: DataTypes.JSONB, allowNull: false },
      payloadHash: { type: DataTypes.STRING(64), allowNull: false, field: 'payload_hash' },
    },
    {
      sequelize,
      tableName: 'operaciones_sync',
      modelName: 'OperacionSync',
      timestamps: false,
    },
  );
  return OperacionSync;
};
