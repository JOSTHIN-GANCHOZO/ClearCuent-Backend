'use strict';

/** R-02: Indices compuestos y parciales para consultas operativas, sync y reportes. */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        'CREATE INDEX IF NOT EXISTS ventas_usuario_fecha_creado_idx ON ventas (usuario_id, fecha DESC, creado_en DESC)',
        { transaction },
      );
      await queryInterface.sequelize.query(
        "CREATE INDEX IF NOT EXISTS ventas_usuario_credito_abiertas_idx ON ventas (usuario_id, cliente_id) WHERE modalidad = 'credito' AND estado IN ('pendiente', 'abonada', 'vencida')",
        { transaction },
      );
      await queryInterface.sequelize.query(
        'CREATE INDEX IF NOT EXISTS cuotas_usuario_estado_vencimiento_idx ON cuotas (usuario_id, estado, fecha_vencimiento)',
        { transaction },
      );
      await queryInterface.sequelize.query(
        'CREATE INDEX IF NOT EXISTS cuotas_venta_numero_idx ON cuotas (venta_id, numero)',
        { transaction },
      );
      await queryInterface.sequelize.query(
        "CREATE INDEX IF NOT EXISTS abonos_venta_vigente_idx ON abonos (venta_id) WHERE estado = 'vigente'",
        { transaction },
      );
      await queryInterface.sequelize.query(
        'CREATE INDEX IF NOT EXISTS egresos_usuario_estado_fecha_idx ON egresos (usuario_id, estado, fecha DESC)',
        { transaction },
      );
      await queryInterface.sequelize.query(
        'CREATE INDEX IF NOT EXISTS clientes_usuario_nombre_id_idx ON clientes (usuario_id, nombre, id)',
        { transaction },
      );
      await queryInterface.sequelize.query(
        'CREATE INDEX IF NOT EXISTS operaciones_sync_usuario_entidad_tipo_idx ON operaciones_sync (usuario_id, entidad_id, tipo)',
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS operaciones_sync_usuario_entidad_tipo_idx', {
        transaction,
      });
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS clientes_usuario_nombre_id_idx', { transaction });
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS egresos_usuario_estado_fecha_idx', { transaction });
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS abonos_venta_vigente_idx', { transaction });
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS cuotas_venta_numero_idx', { transaction });
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS cuotas_usuario_estado_vencimiento_idx', {
        transaction,
      });
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS ventas_usuario_credito_abiertas_idx', {
        transaction,
      });
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS ventas_usuario_fecha_creado_idx', { transaction });
    });
  },
};
