'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'solicitudes_mejora',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          usuario_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: 'usuarios', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE',
          },
          categoria: { type: Sequelize.STRING(30), allowNull: false },
          titulo: { type: Sequelize.STRING(120), allowNull: false },
          descripcion: { type: Sequelize.STRING(1000), allowNull: false },
          estado: {
            type: Sequelize.STRING(30),
            allowNull: false,
            defaultValue: 'pendiente',
          },
          nota_admin: { type: Sequelize.STRING(500), allowNull: true },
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
        `ALTER TABLE solicitudes_mejora
          ADD CONSTRAINT solicitudes_mejora_categoria_check
            CHECK (categoria IN ('nueva_funcion', 'mejora', 'fallo')),
          ADD CONSTRAINT solicitudes_mejora_estado_check
            CHECK (estado IN ('pendiente', 'en_revision', 'implementada', 'descartada')),
          ADD CONSTRAINT solicitudes_mejora_titulo_check CHECK (btrim(titulo) <> ''),
          ADD CONSTRAINT solicitudes_mejora_descripcion_check CHECK (btrim(descripcion) <> ''),
          ADD CONSTRAINT solicitudes_mejora_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );

      await queryInterface.addIndex('solicitudes_mejora', ['usuario_id', 'creado_en'], {
        name: 'solicitudes_mejora_usuario_idx',
        transaction,
      });
      await queryInterface.addIndex('solicitudes_mejora', ['estado', 'creado_en'], {
        name: 'solicitudes_mejora_estado_idx',
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('solicitudes_mejora', { transaction });
    });
  },
};
