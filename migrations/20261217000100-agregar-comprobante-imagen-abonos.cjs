'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE abonos
           ADD COLUMN IF NOT EXISTS comprobante_imagen_clave VARCHAR(255) NULL,
           ADD COLUMN IF NOT EXISTS comprobante_imagen_url TEXT NULL;`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE abonos
           DROP COLUMN IF EXISTS comprobante_imagen_url,
           DROP COLUMN IF EXISTS comprobante_imagen_clave;`,
        { transaction },
      );
    });
  },
};
