import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export type EstadoSync = 'pendiente' | 'sincronizado' | 'error';

export interface ClienteAtributos {
  id: string;
  usuarioId: string;
  nombre: string;
  telefono: string;
  direccion: string | null;
  notas: string | null;
  recordatoriosActivos: boolean;
  limiteCredito: number | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type ClienteCreacion = Optional<
  ClienteAtributos,
  'recordatoriosActivos' | 'limiteCredito' | 'creadoEn' | 'actualizadoEn'
>;

export class Cliente extends Model<ClienteAtributos, ClienteCreacion> {
  declare id: string;
  declare usuarioId: string;
  declare nombre: string;
  declare telefono: string;
  declare direccion: string | null;
  declare notas: string | null;
  declare recordatoriosActivos: boolean;
  declare limiteCredito: number | null;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarCliente = (sequelize: Sequelize): typeof Cliente => {
  Cliente.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      usuarioId: { type: DataTypes.UUID, allowNull: false, field: 'usuario_id' },
      nombre: { type: DataTypes.STRING(120), allowNull: false },
      telefono: { type: DataTypes.STRING(32), allowNull: false },
      direccion: { type: DataTypes.STRING(300), allowNull: true },
      notas: { type: DataTypes.STRING(1000), allowNull: true },
      recordatoriosActivos: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
        field: 'recordatorios_activos',
      },
      limiteCredito: {
        type: DataTypes.BIGINT,
        allowNull: true,
        field: 'limite_credito',
      },
      creadoEn: { type: DataTypes.DATE, allowNull: false, field: 'creado_en' },
      actualizadoEn: { type: DataTypes.DATE, allowNull: false, field: 'actualizado_en' },
    },
    {
      sequelize,
      tableName: 'clientes',
      modelName: 'Cliente',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Cliente;
};
