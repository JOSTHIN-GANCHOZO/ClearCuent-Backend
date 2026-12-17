'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE productos
           ADD COLUMN IF NOT EXISTS imagen_clave VARCHAR(255) NULL,
           ADD COLUMN IF NOT EXISTS imagen_url TEXT NULL;`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE productos
           DROP COLUMN IF EXISTS imagen_url,
           DROP COLUMN IF EXISTS imagen_clave;`,
        { transaction },
      );
    });
  },
};
