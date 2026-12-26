'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE productos
           ADD COLUMN IF NOT EXISTS codigo VARCHAR(60) NULL,
           ADD COLUMN IF NOT EXISTS precio_costo BIGINT NULL CHECK (precio_costo IS NULL OR precio_costo >= 0);`,
        { transaction },
      );
      await queryInterface.sequelize.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS uq_productos_usuario_codigo
           ON productos (usuario_id, lower(codigo))
           WHERE codigo IS NOT NULL AND length(trim(codigo)) > 0;`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `DROP INDEX IF EXISTS uq_productos_usuario_codigo;`,
        { transaction },
      );
      await queryInterface.sequelize.query(
        `ALTER TABLE productos
           DROP COLUMN IF EXISTS precio_costo,
           DROP COLUMN IF EXISTS codigo;`,
        { transaction },
      );
    });
  },
};
