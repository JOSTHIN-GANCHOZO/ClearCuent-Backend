'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // RF-03 CA4: máximo cinco intentos persistentes por código de recuperación.
      await queryInterface.addColumn(
        'codigos_recuperacion',
        'intentos_fallidos',
        {
          type: Sequelize.SMALLINT,
          allowNull: false,
          defaultValue: 0,
        },
        { transaction },
      );
      await queryInterface.sequelize.query(
        `ALTER TABLE codigos_recuperacion
          ADD CONSTRAINT codigos_recuperacion_intentos_check
          CHECK (intentos_fallidos BETWEEN 0 AND 5)`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeConstraint(
        'codigos_recuperacion',
        'codigos_recuperacion_intentos_check',
        { transaction },
      );
      await queryInterface.removeColumn('codigos_recuperacion', 'intentos_fallidos', {
        transaction,
      });
    });
  },
};
