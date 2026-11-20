'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'intentos_autenticacion',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          correo: { type: Sequelize.STRING(254), allowNull: false },
          intentos_fallidos: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
          bloqueado_hasta: { type: Sequelize.DATE, allowNull: true },
          ultimo_intento_en: { type: Sequelize.DATE, allowNull: false },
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
        `ALTER TABLE intentos_autenticacion
          ADD CONSTRAINT intentos_correo_check CHECK (correo <> '' AND correo = lower(btrim(correo))),
          ADD CONSTRAINT intentos_cantidad_check CHECK (intentos_fallidos BETWEEN 0 AND 5),
          ADD CONSTRAINT intentos_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );
      await queryInterface.addIndex('intentos_autenticacion', ['correo'], {
        name: 'intentos_autenticacion_correo_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('intentos_autenticacion', ['ultimo_intento_en'], {
        name: 'intentos_autenticacion_limpieza_idx',
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('intentos_autenticacion');
  },
};
