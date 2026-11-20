'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'cuentas_cobro',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          usuario_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: 'usuarios', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE',
          },
          posicion: { type: Sequelize.SMALLINT, allowNull: false },
          banco: { type: Sequelize.STRING(120), allowNull: false },
          tipo_cuenta: { type: Sequelize.STRING(50), allowNull: false },
          numero_cuenta: { type: Sequelize.STRING(80), allowNull: false },
          titular: { type: Sequelize.STRING(160), allowNull: false },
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
        `ALTER TABLE cuentas_cobro
          ADD CONSTRAINT cuentas_cobro_posicion_check CHECK (posicion BETWEEN 1 AND 5),
          ADD CONSTRAINT cuentas_cobro_banco_check CHECK (btrim(banco) <> ''),
          ADD CONSTRAINT cuentas_cobro_tipo_check CHECK (btrim(tipo_cuenta) <> ''),
          ADD CONSTRAINT cuentas_cobro_numero_check CHECK (btrim(numero_cuenta) <> ''),
          ADD CONSTRAINT cuentas_cobro_titular_check CHECK (btrim(titular) <> ''),
          ADD CONSTRAINT cuentas_cobro_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );
      await queryInterface.addIndex('cuentas_cobro', ['usuario_id', 'posicion'], {
        name: 'cuentas_cobro_usuario_posicion_unique',
        unique: true,
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('cuentas_cobro');
  },
};
