'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE venta_items
           ADD COLUMN IF NOT EXISTS stock_descontado INTEGER NULL CHECK (stock_descontado IS NULL OR stock_descontado >= 0);`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE venta_items
           DROP COLUMN IF EXISTS stock_descontado;`,
        { transaction },
      );
    });
  },
};
