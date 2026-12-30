'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE operaciones_sync
           ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64) NOT NULL DEFAULT '';
         ALTER TABLE operaciones_sync
           ALTER COLUMN payload_hash DROP DEFAULT;`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE operaciones_sync
           DROP COLUMN IF EXISTS payload_hash;`,
        { transaction },
      );
    });
  },
};
