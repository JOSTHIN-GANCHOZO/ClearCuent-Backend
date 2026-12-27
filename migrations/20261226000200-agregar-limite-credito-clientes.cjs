'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE clientes
           ADD COLUMN IF NOT EXISTS limite_credito BIGINT NULL CHECK (limite_credito IS NULL OR limite_credito >= 0);`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE clientes
           DROP COLUMN IF EXISTS limite_credito;`,
        { transaction },
      );
    });
  },
};
