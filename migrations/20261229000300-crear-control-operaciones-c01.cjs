'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'control_operaciones',
        {
          usuario_id: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
            references: { model: 'usuarios', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE',
          },
          estado: {
            type: Sequelize.STRING(32),
            allowNull: false,
            defaultValue: 'movil_activo',
          },
          titular: {
            type: Sequelize.STRING(16),
            allowNull: false,
            defaultValue: 'movil',
          },
          version: {
            type: Sequelize.BIGINT,
            allowNull: false,
            defaultValue: 1,
          },
          dispositivo_id: { type: Sequelize.UUID, allowNull: true },
          sesion_web_id: { type: Sequelize.UUID, allowNull: true },
          solicitud_id: { type: Sequelize.UUID, allowNull: true },
          punto_corte_cursor: { type: Sequelize.TEXT, allowNull: true },
          motivo_bloqueo: { type: Sequelize.STRING(64), allowNull: true },
          requiere_conciliacion: {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: false,
          },
          movil_compatible: {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: true,
          },
          ultima_sync_completa_en: { type: Sequelize.DATE, allowNull: true },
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
        `ALTER TABLE control_operaciones
          ADD CONSTRAINT control_operaciones_estado_check
            CHECK (estado IN ('movil_activo', 'solicitud_web_pendiente', 'cesion_en_curso', 'web_activo', 'devolucion_en_curso', 'recuperacion_pendiente')),
          ADD CONSTRAINT control_operaciones_titular_check
            CHECK (titular IN ('movil', 'web', 'ninguno'))`,
        { transaction },
      );

      await queryInterface.createTable(
        'control_solicitudes',
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          usuario_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: 'usuarios', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'CASCADE',
          },
          tipo: { type: Sequelize.STRING(32), allowNull: false },
          estado: { type: Sequelize.STRING(24), allowNull: false },
          sesion_web_id: { type: Sequelize.UUID, allowNull: true },
          dispositivo_id: { type: Sequelize.UUID, allowNull: true },
          payload_hash: { type: Sequelize.STRING(64), allowNull: false },
          version_resultante: { type: Sequelize.BIGINT, allowNull: true },
          respuesta_json: { type: Sequelize.JSONB, allowNull: true },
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
        `ALTER TABLE control_solicitudes
          ADD CONSTRAINT control_solicitudes_tipo_check
            CHECK (tipo IN ('movil_a_web', 'web_a_movil', 'recuperacion_web', 'conciliacion_movil')),
          ADD CONSTRAINT control_solicitudes_estado_check
            CHECK (estado IN ('pendiente', 'aceptada', 'rechazada', 'cancelada', 'confirmada'))`,
        { transaction },
      );

      await queryInterface.addIndex('control_solicitudes', ['usuario_id', 'creado_en'], {
        name: 'control_solicitudes_usuario_creado_idx',
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('control_solicitudes', { transaction });
      await queryInterface.dropTable('control_operaciones', { transaction });
    });
  },
};
