'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // RF-01 CA6/AM-48: no persistir correo, código ni comprobante en texto legible.
      await queryInterface.createTable(
        'verificaciones_correo',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          correo_hmac: { type: Sequelize.TEXT, allowNull: false },
          hash_codigo: { type: Sequelize.TEXT, allowNull: false },
          hash_comprobante: { type: Sequelize.TEXT, allowNull: true },
          intentos_fallidos: { type: Sequelize.SMALLINT, allowNull: false, defaultValue: 0 },
          expira_codigo_en: { type: Sequelize.DATE, allowNull: false },
          verificado_en: { type: Sequelize.DATE, allowNull: true },
          expira_comprobante_en: { type: Sequelize.DATE, allowNull: true },
          usado_en: { type: Sequelize.DATE, allowNull: true },
          invalidado_en: { type: Sequelize.DATE, allowNull: true },
          usuario_id: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: 'usuarios', key: 'id' },
            onUpdate: 'CASCADE',
            // RF-55: la eliminación total de la cuenta incluye su evidencia de verificación.
            onDelete: 'CASCADE',
          },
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
        `ALTER TABLE verificaciones_correo
          ADD CONSTRAINT verificaciones_correo_hmac_check CHECK (btrim(correo_hmac) <> ''),
          ADD CONSTRAINT verificaciones_hash_codigo_check CHECK (btrim(hash_codigo) <> ''),
          ADD CONSTRAINT verificaciones_hash_comprobante_check
            CHECK (hash_comprobante IS NULL OR btrim(hash_comprobante) <> ''),
          ADD CONSTRAINT verificaciones_intentos_check CHECK (intentos_fallidos BETWEEN 0 AND 5),
          ADD CONSTRAINT verificaciones_expira_codigo_check CHECK (expira_codigo_en > creado_en),
          ADD CONSTRAINT verificaciones_confirmacion_check CHECK (
            (verificado_en IS NULL AND hash_comprobante IS NULL AND expira_comprobante_en IS NULL)
            OR
            (verificado_en IS NOT NULL AND hash_comprobante IS NOT NULL
              AND expira_comprobante_en IS NOT NULL
              AND verificado_en >= creado_en
              AND verificado_en <= expira_codigo_en
              AND expira_comprobante_en > verificado_en)
          ),
          ADD CONSTRAINT verificaciones_uso_check CHECK (
            (usado_en IS NULL AND usuario_id IS NULL)
            OR
            (usado_en IS NOT NULL AND usuario_id IS NOT NULL
              AND verificado_en IS NOT NULL
              AND usado_en >= verificado_en
              AND usado_en <= expira_comprobante_en)
          ),
          ADD CONSTRAINT verificaciones_invalidado_check CHECK (
            invalidado_en IS NULL OR invalidado_en >= creado_en
          ),
          ADD CONSTRAINT verificaciones_terminal_check CHECK (
            usado_en IS NULL OR invalidado_en IS NULL
          ),
          ADD CONSTRAINT verificaciones_actualizado_check CHECK (actualizado_en >= creado_en)`,
        { transaction },
      );

      // AM-48: una sola fila reutilizable por correo serializa solicitudes concurrentes.
      await queryInterface.addIndex('verificaciones_correo', ['correo_hmac'], {
        name: 'verificaciones_correo_hmac_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('verificaciones_correo', ['hash_codigo'], {
        name: 'verificaciones_hash_codigo_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('verificaciones_correo', ['hash_comprobante'], {
        name: 'verificaciones_hash_comprobante_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('verificaciones_correo', ['usuario_id'], {
        name: 'verificaciones_usuario_unique',
        unique: true,
        transaction,
      });
      await queryInterface.addIndex('verificaciones_correo', ['expira_codigo_en'], {
        name: 'verificaciones_expira_codigo_idx',
        transaction,
      });
      await queryInterface.addIndex('verificaciones_correo', ['expira_comprobante_en'], {
        name: 'verificaciones_expira_comprobante_idx',
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('verificaciones_correo');
  },
};
