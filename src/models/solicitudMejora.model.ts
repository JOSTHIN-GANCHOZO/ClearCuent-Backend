import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export type CategoriaSolicitud = 'nueva_funcion' | 'mejora' | 'fallo';
export type EstadoSolicitud = 'pendiente' | 'en_revision' | 'implementada' | 'descartada';

export interface SolicitudMejoraAtributos {
  id: string;
  usuarioId: string;
  categoria: CategoriaSolicitud;
  titulo: string;
  descripcion: string;
  estado: EstadoSolicitud;
  notaAdmin: string | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type SolicitudMejoraCreacion = Optional<
  SolicitudMejoraAtributos,
  'estado' | 'notaAdmin' | 'creadoEn' | 'actualizadoEn'
>;

export class SolicitudMejora extends Model<
  SolicitudMejoraAtributos,
  SolicitudMejoraCreacion
> {
  declare id: string;
  declare usuarioId: string;
  declare categoria: CategoriaSolicitud;
  declare titulo: string;
  declare descripcion: string;
  declare estado: EstadoSolicitud;
  declare notaAdmin: string | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarSolicitudMejora = (
  sequelize: Sequelize,
): typeof SolicitudMejora => {
  SolicitudMejora.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      categoria: { type: DataTypes.STRING(30), allowNull: false },
      titulo: { type: DataTypes.STRING(120), allowNull: false },
      descripcion: { type: DataTypes.STRING(1000), allowNull: false },
      estado: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'pendiente',
      },
      notaAdmin: {
        type: DataTypes.STRING(500),
        allowNull: true,
        field: 'nota_admin',
      },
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
      tableName: 'solicitudes_mejora',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return SolicitudMejora;
};
