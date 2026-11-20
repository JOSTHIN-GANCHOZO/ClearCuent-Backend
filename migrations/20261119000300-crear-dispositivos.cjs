'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'dispositivos',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          usuario_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: 'usuarios', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE',
          },
          token_expo: { type: Sequelize.TEXT, allowNull: true },
          revocado_en: { type: Sequelize.DATE, allowNull: true },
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
        `ALTER TABLE dispositivos
          ADD CONSTRAINT dispositivos_token_check CHECK (token_expo IS NULL OR btrim(token_expo) <> ''),
          ADD CONSTRAINT dispositivos_revocado_check CHECK (revocado_en IS NULL OR revocado_en >= creado_en),
          ADD CONSTRAINT dispositivos_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );
      await queryInterface.addIndex('dispositivos', ['id', 'usuario_id'], {
        name: 'dispositivos_id_usuario_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('dispositivos', ['token_expo'], {
        name: 'dispositivos_token_expo_unique',
        unique: true,
        where: { token_expo: { [Sequelize.Op.ne]: null } },
        transaction,
      });
      await queryInterface.addIndex('dispositivos', ['usuario_id'], {
        name: 'dispositivos_usuario_activo_unique',
        unique: true,
        where: { revocado_en: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('dispositivos');
  },
};
