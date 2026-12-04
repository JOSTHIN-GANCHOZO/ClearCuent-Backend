'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // RF-03 CA2-CA4: el comprobante de recuperación se persiste solo por hash.
      await queryInterface.addColumn(
        'codigos_recuperacion',
        'hash_comprobante',
        { type: Sequelize.TEXT, allowNull: true },
        { transaction },
      );
      await queryInterface.addColumn(
        'codigos_recuperacion',
        'expira_comprobante_en',
        { type: Sequelize.DATE, allowNull: true },
        { transaction },
      );
      await queryInterface.addColumn(
        'codigos_recuperacion',
        'comprobante_usado_en',
        { type: Sequelize.DATE, allowNull: true },
        { transaction },
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE codigos_recuperacion
          ADD CONSTRAINT codigos_recuperacion_comprobante_coherencia_check CHECK (
            (hash_comprobante IS NULL
              AND expira_comprobante_en IS NULL
              AND comprobante_usado_en IS NULL)
            OR
            (hash_comprobante IS NOT NULL
              AND btrim(hash_comprobante) <> ''
              AND expira_comprobante_en IS NOT NULL
              AND usado_en IS NOT NULL
              AND expira_comprobante_en > usado_en
              AND (comprobante_usado_en IS NULL OR comprobante_usado_en >= usado_en))
          )`,
        { transaction },
      );
      await queryInterface.addIndex('codigos_recuperacion', ['hash_comprobante'], {
        name: 'codigos_recuperacion_hash_comprobante_unique',
        unique: true,
        where: { hash_comprobante: { [Sequelize.Op.ne]: null } },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeIndex(
        'codigos_recuperacion',
        'codigos_recuperacion_hash_comprobante_unique',
        { transaction },
      );
      await queryInterface.removeConstraint(
        'codigos_recuperacion',
        'codigos_recuperacion_comprobante_coherencia_check',
        { transaction },
      );
      await queryInterface.removeColumn('codigos_recuperacion', 'comprobante_usado_en', {
        transaction,
      });
      await queryInterface.removeColumn('codigos_recuperacion', 'expira_comprobante_en', {
        transaction,
      });
      await queryInterface.removeColumn('codigos_recuperacion', 'hash_comprobante', {
        transaction,
      });
    });
  },
};
