'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE productos
           ADD COLUMN IF NOT EXISTS stock INTEGER NULL CHECK (stock IS NULL OR stock >= 0),
           ADD COLUMN IF NOT EXISTS stock_minimo INTEGER NULL CHECK (stock_minimo IS NULL OR stock_minimo >= 0);`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE productos
           DROP COLUMN IF EXISTS stock_minimo,
           DROP COLUMN IF EXISTS stock;`,
        { transaction },
      );
    });
  },
};
