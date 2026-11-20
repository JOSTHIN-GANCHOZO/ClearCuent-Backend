'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'codigos_recuperacion',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          usuario_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: 'usuarios', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE',
          },
          hash_codigo: { type: Sequelize.TEXT, allowNull: false },
          expira_en: { type: Sequelize.DATE, allowNull: false },
          usado_en: { type: Sequelize.DATE, allowNull: true },
          invalidado_en: { type: Sequelize.DATE, allowNull: true },
          creado_en: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
          },
          actualizado_en: {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
          },
        },
        { transaction },
      );
      await queryInterface.sequelize.query(
        `ALTER TABLE codigos_recuperacion
          ADD CONSTRAINT codigos_hash_check CHECK (btrim(hash_codigo) <> ''),
          ADD CONSTRAINT codigos_expira_check CHECK (expira_en > creado_en),
          ADD CONSTRAINT codigos_usado_check CHECK (usado_en IS NULL OR usado_en >= creado_en),
          ADD CONSTRAINT codigos_invalidado_check CHECK (invalidado_en IS NULL OR invalidado_en >= creado_en),
          ADD CONSTRAINT codigos_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );
      await queryInterface.addIndex('codigos_recuperacion', ['hash_codigo'], {
        name: 'codigos_recuperacion_hash_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('codigos_recuperacion', ['usuario_id'], {
        name: 'codigos_recuperacion_pendiente_unique',
        unique: true,
        where: { usado_en: null, invalidado_en: null },
        transaction,
      });
      await queryInterface.addIndex('codigos_recuperacion', ['expira_en'], {
        name: 'codigos_recuperacion_limpieza_idx',
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('codigos_recuperacion');
  },
};
