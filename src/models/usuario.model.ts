import { DataTypes, Model, type Optional, type Sequelize } from 'sequelize';

export type RolUsuario = 'MERCHANT' | 'ADMIN';

export interface UsuarioAtributos {
  id: string;
  nombre: string;
  negocio: string;
  correo: string;
  hashContrasena: string | null;
  googleSub: string | null;
  rol: RolUsuario;
  esCuentaPrueba: boolean;
  accesoAdminRevocadoEn: Date | null;
  zonaHoraria: string;
  politicaAceptadaEn: Date;
  terminosAceptadosEn: Date;
  mayoriaEdadDeclaradaEn: Date;
  creadoEn: Date;
  actualizadoEn: Date;
}

export type UsuarioCreacion = Optional<
  UsuarioAtributos,
  'hashContrasena' | 'googleSub' | 'rol' | 'esCuentaPrueba' | 'accesoAdminRevocadoEn' | 'zonaHoraria' | 'creadoEn' | 'actualizadoEn'
>;

export class Usuario extends Model<UsuarioAtributos, UsuarioCreacion> {
  declare id: string;
  declare nombre: string;
  declare negocio: string;
  declare correo: string;
  declare hashContrasena: string | null;
  declare googleSub: string | null;
  declare rol: RolUsuario;
  declare esCuentaPrueba: boolean;
  declare accesoAdminRevocadoEn: Date | null;
  declare zonaHoraria: string;
  declare politicaAceptadaEn: Date;
  declare terminosAceptadosEn: Date;
  declare mayoriaEdadDeclaradaEn: Date;
  declare creadoEn: Date;
  declare actualizadoEn: Date;
}

export const inicializarUsuario = (sequelize: Sequelize): typeof Usuario => {
  Usuario.init(
    {
      id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
      nombre: { type: DataTypes.STRING(120), allowNull: false },
      negocio: { type: DataTypes.STRING(160), allowNull: false },
      correo: { type: DataTypes.STRING(254), allowNull: false, unique: true },
      hashContrasena: {
        type: DataTypes.TEXT,
        allowNull: true,
        field: 'hash_contrasena',
      },
      googleSub: {
        type: DataTypes.STRING(255),
        allowNull: true,
        field: 'google_sub',
      },
      rol: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'MERCHANT' },
      esCuentaPrueba: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        field: 'es_cuenta_prueba',
      },
      accesoAdminRevocadoEn: {
        type: DataTypes.DATE,
        allowNull: true,
        field: 'acceso_admin_revocado_en',
      },
      zonaHoraria: {
        type: DataTypes.STRING(64),
        allowNull: false,
        defaultValue: 'America/Guayaquil',
        field: 'zona_horaria',
      },
      politicaAceptadaEn: {
        type: DataTypes.DATE,
        allowNull: false,
        field: 'politica_aceptada_en',
      },
      terminosAceptadosEn: {
        type: DataTypes.DATE,
        allowNull: false,
        field: 'terminos_aceptados_en',
      },
      mayoriaEdadDeclaradaEn: {
        type: DataTypes.DATE,
        allowNull: false,
        field: 'mayoria_edad_declarada_en',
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
      tableName: 'usuarios',
      modelName: 'Usuario',
      timestamps: true,
      createdAt: 'creadoEn',
      updatedAt: 'actualizadoEn',
    },
  );
  return Usuario;
};
