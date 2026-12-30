'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('sesiones', 'familia_id', {
      type: Sequelize.UUID,
      allowNull: true,
    });
    await queryInterface.sequelize.query(
      'UPDATE sesiones SET familia_id = id WHERE familia_id IS NULL',
    );
    await queryInterface.changeColumn('sesiones', 'familia_id', {
      type: Sequelize.UUID,
      allowNull: false,
    });

    await queryInterface.addColumn('sesiones', 'hash_token_anterior', {
      type: Sequelize.TEXT,
      allowNull: true,
    });
    await queryInterface.addColumn('sesiones', 'rotado_en', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn('sesiones', 'reutilizado_detectado_en', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn('sesiones', 'ultimo_uso_en', {
      type: Sequelize.DATE,
      allowNull: true,
    });

    await queryInterface.addIndex('sesiones', ['familia_id'], {
      name: 'sesiones_familia_id_idx',
    });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('sesiones', 'sesiones_familia_id_idx');
    await queryInterface.removeColumn('sesiones', 'ultimo_uso_en');
    await queryInterface.removeColumn('sesiones', 'reutilizado_detectado_en');
    await queryInterface.removeColumn('sesiones', 'rotado_en');
    await queryInterface.removeColumn('sesiones', 'hash_token_anterior');
    await queryInterface.removeColumn('sesiones', 'familia_id');
  },
};
