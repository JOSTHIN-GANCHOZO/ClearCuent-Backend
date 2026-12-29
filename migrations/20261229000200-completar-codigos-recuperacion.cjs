'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const tabla = await queryInterface.describeTable('codigos_recuperacion');
      if (!tabla.intentos_fallidos) {
        await queryInterface.addColumn(
          'codigos_recuperacion',
          'intentos_fallidos',
          { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
          { transaction },
        );
      }
      if (!tabla.hash_comprobante) {
        await queryInterface.addColumn(
          'codigos_recuperacion',
          'hash_comprobante',
          { type: Sequelize.TEXT, allowNull: true, unique: true },
          { transaction },
        );
      }
      if (!tabla.expira_comprobante_en) {
        await queryInterface.addColumn(
          'codigos_recuperacion',
          'expira_comprobante_en',
          { type: Sequelize.DATE, allowNull: true },
          { transaction },
        );
      }
      if (!tabla.comprobante_usado_en) {
        await queryInterface.addColumn(
          'codigos_recuperacion',
          'comprobante_usado_en',
          { type: Sequelize.DATE, allowNull: true },
          { transaction },
        );
      }
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const tabla = await queryInterface.describeTable('codigos_recuperacion');
      if (tabla.comprobante_usado_en) {
        await queryInterface.removeColumn('codigos_recuperacion', 'comprobante_usado_en', { transaction });
      }
      if (tabla.expira_comprobante_en) {
        await queryInterface.removeColumn('codigos_recuperacion', 'expira_comprobante_en', { transaction });
      }
      if (tabla.hash_comprobante) {
        await queryInterface.removeColumn('codigos_recuperacion', 'hash_comprobante', { transaction });
      }
      if (tabla.intentos_fallidos) {
        await queryInterface.removeColumn('codigos_recuperacion', 'intentos_fallidos', { transaction });
      }
    });
  },
};
