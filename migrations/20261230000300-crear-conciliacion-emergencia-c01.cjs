'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `CREATE TABLE IF NOT EXISTS conciliaciones_control (
           id UUID PRIMARY KEY,
           usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
           solicitud_id UUID NOT NULL,
           sesion_web_id UUID NOT NULL,
           dispositivo_revocado_id UUID NULL,
           motivo VARCHAR(64) NOT NULL,
           estado VARCHAR(16) NOT NULL CHECK (estado IN ('abierta', 'cerrada')),
           tipo_cierre VARCHAR(32) NULL CHECK (tipo_cierre IS NULL OR tipo_cierre IN ('telefono_recuperado', 'telefono_irrecuperable')),
           fundamento_cierre TEXT NULL,
           version_anterior BIGINT NOT NULL,
           version_nueva BIGINT NOT NULL,
           ultimo_saldo_confirmado_en TIMESTAMPTZ NULL,
           creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
           cerrado_en TIMESTAMPTZ NULL,
           reabierto_en TIMESTAMPTZ NULL,
           actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
           CONSTRAINT conciliaciones_control_usuario_solicitud_unique UNIQUE (usuario_id, solicitud_id)
         );
         CREATE INDEX IF NOT EXISTS conciliaciones_control_usuario_estado_idx
           ON conciliaciones_control(usuario_id, estado, creado_en DESC);

         CREATE TABLE IF NOT EXISTS conciliacion_movimientos (
           id UUID PRIMARY KEY,
           conciliacion_id UUID NOT NULL REFERENCES conciliaciones_control(id) ON UPDATE RESTRICT ON DELETE CASCADE,
           usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
           origen VARCHAR(24) NOT NULL CHECK (origen IN ('telefono_recuperado', 'evidencia_manual')),
           id_operacion_origen UUID NULL,
           tipo VARCHAR(32) NOT NULL,
           venta_id UUID NULL,
           cliente_id UUID NULL,
           monto BIGINT NOT NULL CHECK (monto >= 0 AND monto <= 9007199254740991),
           fecha_negocio VARCHAR(10) NOT NULL,
           metodo_pago VARCHAR(16) NULL,
           clasificacion VARCHAR(24) NOT NULL CHECK (clasificacion IN ('confirmado', 'ausente', 'ambiguo', 'contradictorio')),
           decision VARCHAR(24) NOT NULL DEFAULT 'pendiente' CHECK (decision IN ('pendiente', 'enlazado_existente', 'registrado_nuevo', 'descartado')),
           abono_relacionado_id UUID NULL,
           nota TEXT NULL,
           datos_json JSONB NOT NULL DEFAULT '{}'::jsonb,
           creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
           resuelto_en TIMESTAMPTZ NULL
         );
         CREATE INDEX IF NOT EXISTS conciliacion_movimientos_conciliacion_idx
           ON conciliacion_movimientos(conciliacion_id, usuario_id, decision);`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `DROP TABLE IF EXISTS conciliacion_movimientos;
         DROP TABLE IF EXISTS conciliaciones_control;`,
        { transaction },
      );
    });
  },
};
