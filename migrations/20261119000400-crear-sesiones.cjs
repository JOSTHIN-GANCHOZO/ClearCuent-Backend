'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'sesiones',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          usuario_id: { type: Sequelize.UUID, allowNull: false },
          dispositivo_id: { type: Sequelize.UUID, allowNull: false },
          hash_token_renovacion: { type: Sequelize.TEXT, allowNull: false },
          expira_en: { type: Sequelize.DATE, allowNull: false },
          revocada_en: { type: Sequelize.DATE, allowNull: true },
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
        `ALTER TABLE sesiones
          ADD CONSTRAINT sesiones_dispositivo_usuario_fk
            FOREIGN KEY (dispositivo_id, usuario_id)
            REFERENCES dispositivos(id, usuario_id)
            ON UPDATE CASCADE ON DELETE CASCADE,
          ADD CONSTRAINT sesiones_hash_check CHECK (btrim(hash_token_renovacion) <> ''),
          ADD CONSTRAINT sesiones_expira_check CHECK (expira_en > creado_en),
          ADD CONSTRAINT sesiones_revocada_check CHECK (revocada_en IS NULL OR revocada_en >= creado_en),
          ADD CONSTRAINT sesiones_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );
      await queryInterface.addIndex('sesiones', ['hash_token_renovacion'], {
        name: 'sesiones_hash_token_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('sesiones', ['usuario_id'], {
        name: 'sesiones_usuario_no_revocada_unique',
        unique: true,
        where: { revocada_en: null },
        transaction,
      });
      await queryInterface.addIndex('sesiones', ['expira_en'], {
        name: 'sesiones_expira_idx',
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('sesiones');
  },
};
