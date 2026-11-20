'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'usuarios',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          nombre: { type: Sequelize.STRING(120), allowNull: false },
          negocio: { type: Sequelize.STRING(160), allowNull: false },
          correo: { type: Sequelize.STRING(254), allowNull: false },
          hash_contrasena: { type: Sequelize.TEXT, allowNull: false },
          rol: {
            type: Sequelize.STRING(8),
            allowNull: false,
            defaultValue: 'MERCHANT',
          },
          zona_horaria: {
            type: Sequelize.STRING(64),
            allowNull: false,
            defaultValue: 'America/Guayaquil',
          },
          politica_aceptada_en: { type: Sequelize.DATE, allowNull: false },
          terminos_aceptados_en: { type: Sequelize.DATE, allowNull: false },
          mayoria_edad_declarada_en: { type: Sequelize.DATE, allowNull: false },
          creado_en: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
          },
          actualizado_en: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
          },
        },
        { transaction },
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE usuarios
          ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('MERCHANT', 'ADMIN')),
          ADD CONSTRAINT usuarios_nombre_check CHECK (btrim(nombre) <> ''),
          ADD CONSTRAINT usuarios_negocio_check CHECK (btrim(negocio) <> ''),
          ADD CONSTRAINT usuarios_correo_check CHECK (correo <> '' AND correo = lower(btrim(correo))),
          ADD CONSTRAINT usuarios_hash_contrasena_check CHECK (btrim(hash_contrasena) <> ''),
          ADD CONSTRAINT usuarios_aceptacion_legal_check CHECK (
            politica_aceptada_en = terminos_aceptados_en
            AND terminos_aceptados_en = mayoria_edad_declarada_en
          ),
          ADD CONSTRAINT usuarios_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );
      await queryInterface.addIndex('usuarios', ['correo'], {
        name: 'usuarios_correo_unique',
        unique: true,
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('usuarios');
  },
};
