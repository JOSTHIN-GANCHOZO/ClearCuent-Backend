'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.changeColumn(
        'usuarios',
        'hash_contrasena',
        { type: Sequelize.TEXT, allowNull: true },
        { transaction },
      );
      await queryInterface.addColumn(
        'usuarios',
        'google_sub',
        { type: Sequelize.STRING(255), allowNull: true },
        { transaction },
      );
      await queryInterface.sequelize.query(
        `CREATE UNIQUE INDEX usuarios_google_sub_unique
         ON usuarios (google_sub)
         WHERE google_sub IS NOT NULL`,
        { transaction },
      );
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `DROP INDEX IF EXISTS usuarios_google_sub_unique`,
        { transaction },
      );
      await queryInterface.removeColumn('usuarios', 'google_sub', { transaction });
      await queryInterface.changeColumn(
        'usuarios',
        'hash_contrasena',
        { type: Sequelize.TEXT, allowNull: false },
        { transaction },
      );
    });
  },
};
