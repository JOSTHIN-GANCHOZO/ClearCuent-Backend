'use strict';

// RF-46–RF-50 / RN 5.6.1–5.6.11: esquema comercial e idempotencia sync v1.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `CREATE TABLE clientes (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          nombre VARCHAR(120) NOT NULL CHECK (btrim(nombre) <> ''),
          telefono VARCHAR(32) NOT NULL CHECK (btrim(telefono) <> ''),
          direccion VARCHAR(300) NULL CHECK (direccion IS NULL OR btrim(direccion) <> ''),
          notas VARCHAR(1000) NULL CHECK (notas IS NULL OR btrim(notas) <> ''),
          recordatorios_activos BOOLEAN NOT NULL DEFAULT true,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT clientes_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT clientes_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX clientes_cursor_idx ON clientes(usuario_id, actualizado_en, id);

        CREATE TABLE productos (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          nombre VARCHAR(120) NOT NULL CHECK (btrim(nombre) <> ''),
          precio BIGINT NOT NULL CHECK (precio > 0 AND precio <= 9007199254740991),
          categoria VARCHAR(80) NULL CHECK (categoria IS NULL OR btrim(categoria) <> ''),
          activo BOOLEAN NOT NULL DEFAULT true,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT productos_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT productos_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX productos_cursor_idx ON productos(usuario_id, actualizado_en, id);

        CREATE TABLE ventas (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          cliente_id UUID NULL,
          modalidad VARCHAR(7) NOT NULL CHECK (modalidad IN ('contado', 'credito')),
          total BIGINT NOT NULL CHECK (total > 0 AND total <= 9007199254740991),
          fecha DATE NOT NULL,
          numero_cuotas SMALLINT NULL CHECK (numero_cuotas BETWEEN 1 AND 12),
          frecuencia VARCHAR(10) NULL CHECK (frecuencia IN ('semanal', 'quincenal', 'mensual')),
          estado VARCHAR(10) NOT NULL CHECK (estado IN ('pagada', 'abonada', 'pendiente', 'vencida', 'anulada')),
          motivo_anulacion VARCHAR(500) NULL,
          revisar BOOLEAN NOT NULL DEFAULT false,
          codigo_comprobante VARCHAR(6) NULL CHECK (codigo_comprobante IS NULL OR codigo_comprobante ~ '^[0-9]{6}$'),
          codigo_provisional VARCHAR(8) NULL CHECK (codigo_provisional IS NULL OR codigo_provisional ~ '^P-[0-9]{6}$'),
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT ventas_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT ventas_cliente_usuario_fk FOREIGN KEY (cliente_id, usuario_id)
            REFERENCES clientes(id, usuario_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          CONSTRAINT ventas_coherencia_modalidad_check CHECK (
            (modalidad = 'contado' AND numero_cuotas IS NULL AND frecuencia IS NULL)
            OR (modalidad = 'credito' AND cliente_id IS NOT NULL AND numero_cuotas IS NOT NULL AND frecuencia IS NOT NULL)
          ),
          CONSTRAINT ventas_anulacion_check CHECK (
            (estado = 'anulada' AND motivo_anulacion IS NOT NULL AND btrim(motivo_anulacion) <> '')
            OR (estado <> 'anulada' AND motivo_anulacion IS NULL)
          ),
          CONSTRAINT ventas_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX ventas_cursor_idx ON ventas(usuario_id, actualizado_en, id);

        CREATE TABLE venta_items (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          venta_id UUID NOT NULL,
          producto_id UUID NULL,
          concepto VARCHAR(160) NOT NULL CHECK (btrim(concepto) <> ''),
          cantidad INTEGER NOT NULL CHECK (cantidad > 0),
          precio_unitario BIGINT NOT NULL CHECK (precio_unitario > 0 AND precio_unitario <= 9007199254740991),
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT venta_items_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT venta_items_venta_usuario_fk FOREIGN KEY (venta_id, usuario_id)
            REFERENCES ventas(id, usuario_id) ON UPDATE RESTRICT ON DELETE CASCADE,
          CONSTRAINT venta_items_producto_usuario_fk FOREIGN KEY (producto_id, usuario_id)
            REFERENCES productos(id, usuario_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
          CONSTRAINT venta_items_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX venta_items_cursor_idx ON venta_items(usuario_id, actualizado_en, id);

        CREATE TABLE cuotas (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          venta_id UUID NOT NULL,
          numero SMALLINT NOT NULL CHECK (numero > 0),
          fecha_vencimiento DATE NOT NULL,
          monto BIGINT NOT NULL CHECK (monto > 0 AND monto <= 9007199254740991),
          monto_pagado BIGINT NOT NULL DEFAULT 0 CHECK (
            monto_pagado >= 0 AND monto_pagado <= monto AND monto_pagado <= 9007199254740991
          ),
          estado VARCHAR(9) NOT NULL CHECK (estado IN ('pendiente', 'parcial', 'pagada', 'vencida')),
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT cuotas_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT cuotas_id_usuario_venta_unique UNIQUE (id, usuario_id, venta_id),
          CONSTRAINT cuotas_venta_usuario_fk FOREIGN KEY (venta_id, usuario_id)
            REFERENCES ventas(id, usuario_id) ON UPDATE RESTRICT ON DELETE CASCADE,
          CONSTRAINT cuotas_venta_numero_unique UNIQUE (venta_id, numero),
          CONSTRAINT cuotas_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX cuotas_cursor_idx ON cuotas(usuario_id, actualizado_en, id);

        CREATE TABLE abonos (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          venta_id UUID NOT NULL,
          monto BIGINT NOT NULL CHECK (monto > 0 AND monto <= 9007199254740991),
          fecha DATE NOT NULL,
          metodo_pago VARCHAR(13) NOT NULL CHECK (metodo_pago IN ('efectivo', 'transferencia')),
          referencia VARCHAR(120) NULL CHECK (referencia IS NULL OR btrim(referencia) <> ''),
          tipo VARCHAR(12) NOT NULL CHECK (tipo IN ('contado', 'pago_inicial', 'abono')),
          revisar BOOLEAN NOT NULL DEFAULT false,
          codigo_comprobante VARCHAR(6) NULL CHECK (codigo_comprobante IS NULL OR codigo_comprobante ~ '^[0-9]{6}$'),
          codigo_provisional VARCHAR(8) NULL CHECK (codigo_provisional IS NULL OR codigo_provisional ~ '^P-[0-9]{6}$'),
          estado VARCHAR(7) NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulado')),
          motivo_anulacion VARCHAR(500) NULL,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT abonos_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT abonos_id_usuario_venta_unique UNIQUE (id, usuario_id, venta_id),
          CONSTRAINT abonos_venta_usuario_fk FOREIGN KEY (venta_id, usuario_id)
            REFERENCES ventas(id, usuario_id) ON UPDATE RESTRICT ON DELETE CASCADE,
          CONSTRAINT abonos_anulacion_check CHECK (
            (estado = 'anulado' AND motivo_anulacion IS NOT NULL AND btrim(motivo_anulacion) <> '')
            OR (estado = 'vigente' AND motivo_anulacion IS NULL)
          ),
          CONSTRAINT abonos_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX abonos_cursor_idx ON abonos(usuario_id, actualizado_en, id);

        CREATE TABLE abonos_cuotas (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          venta_id UUID NOT NULL,
          abono_id UUID NOT NULL,
          cuota_id UUID NOT NULL,
          monto_aplicado BIGINT NOT NULL CHECK (monto_aplicado > 0 AND monto_aplicado <= 9007199254740991),
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT abonos_cuotas_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT abonos_cuotas_abono_usuario_venta_fk FOREIGN KEY (abono_id, usuario_id, venta_id)
            REFERENCES abonos(id, usuario_id, venta_id) ON UPDATE RESTRICT ON DELETE CASCADE,
          CONSTRAINT abonos_cuotas_cuota_usuario_venta_fk FOREIGN KEY (cuota_id, usuario_id, venta_id)
            REFERENCES cuotas(id, usuario_id, venta_id) ON UPDATE RESTRICT ON DELETE CASCADE,
          CONSTRAINT abonos_cuotas_abono_cuota_unique UNIQUE (abono_id, cuota_id),
          CONSTRAINT abonos_cuotas_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX abonos_cuotas_cursor_idx ON abonos_cuotas(usuario_id, actualizado_en, id);

        CREATE TABLE egresos (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          tipo VARCHAR(9) NOT NULL CHECK (tipo IN ('gasto', 'inversion')),
          concepto VARCHAR(160) NOT NULL CHECK (btrim(concepto) <> ''),
          monto BIGINT NOT NULL CHECK (monto > 0 AND monto <= 9007199254740991),
          fecha DATE NOT NULL,
          estado VARCHAR(7) NOT NULL DEFAULT 'vigente' CHECK (estado IN ('vigente', 'anulado')),
          motivo_anulacion VARCHAR(500) NULL,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT egresos_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT egresos_anulacion_check CHECK (
            (estado = 'anulado' AND motivo_anulacion IS NOT NULL AND btrim(motivo_anulacion) <> '')
            OR (estado = 'vigente' AND motivo_anulacion IS NULL)
          ),
          CONSTRAINT egresos_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX egresos_cursor_idx ON egresos(usuario_id, actualizado_en, id);

        CREATE TABLE config_recordatorios (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          dias_antes SMALLINT NOT NULL DEFAULT 3 CHECK (dias_antes BETWEEN 1 AND 7),
          aviso_dia_vencimiento BOOLEAN NOT NULL DEFAULT true,
          frecuencia_mora SMALLINT NOT NULL DEFAULT 3 CHECK (frecuencia_mora BETWEEN 1 AND 7),
          max_recordatorios SMALLINT NOT NULL DEFAULT 5 CHECK (max_recordatorios BETWEEN 1 AND 10),
          hora_envio TIME NOT NULL DEFAULT '09:00:00' CHECK (
            hora_envio BETWEEN TIME '08:00:00' AND TIME '20:00:00'
          ),
          plantilla_mensaje VARCHAR(2000) NOT NULL CHECK (btrim(plantilla_mensaje) <> ''),
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT config_recordatorios_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT config_recordatorios_usuario_unique UNIQUE (usuario_id),
          CONSTRAINT config_recordatorios_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX config_recordatorios_cursor_idx ON config_recordatorios(usuario_id, actualizado_en, id);

        CREATE TABLE recordatorios (
          id UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          cuota_id UUID NOT NULL,
          fecha_envio TIMESTAMPTZ NOT NULL,
          canal VARCHAR(8) NOT NULL CHECK (canal IN ('push', 'whatsapp')),
          estado VARCHAR(10) NOT NULL CHECK (estado IN ('pendiente', 'enviado', 'iniciado', 'cancelado')),
          creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT recordatorios_id_usuario_unique UNIQUE (id, usuario_id),
          CONSTRAINT recordatorios_cuota_usuario_fk FOREIGN KEY (cuota_id, usuario_id)
            REFERENCES cuotas(id, usuario_id) ON UPDATE RESTRICT ON DELETE CASCADE,
          CONSTRAINT recordatorios_actualizado_check CHECK (actualizado_en >= creado_en)
        );
        CREATE INDEX recordatorios_cursor_idx ON recordatorios(usuario_id, actualizado_en, id);

        CREATE TABLE operaciones_sync (
          id_operacion UUID PRIMARY KEY,
          usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
          dispositivo_id UUID NOT NULL,
          tipo VARCHAR(32) NOT NULL CHECK (tipo IN (
            'cliente.crear', 'producto.crear', 'venta.crear', 'abono.crear',
            'venta.anular', 'abono.anular', 'egreso.crear', 'egreso.anular'
          )),
          entidad_id UUID NOT NULL,
          fecha_recibida TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          resultado VARCHAR(9) NOT NULL CHECK (resultado IN ('aceptada', 'rechazada')),
          respuesta JSONB NOT NULL CHECK (jsonb_typeof(respuesta) = 'object'),
          CONSTRAINT operaciones_sync_dispositivo_usuario_fk FOREIGN KEY (dispositivo_id, usuario_id)
            REFERENCES dispositivos(id, usuario_id)
            ON UPDATE RESTRICT ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
        );
        CREATE INDEX operaciones_sync_usuario_fecha_idx
          ON operaciones_sync(usuario_id, fecha_recibida, id_operacion);`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `DROP TABLE IF EXISTS operaciones_sync;
         DROP TABLE IF EXISTS recordatorios;
         DROP TABLE IF EXISTS config_recordatorios;
         DROP TABLE IF EXISTS egresos;
         DROP TABLE IF EXISTS abonos_cuotas;
         DROP TABLE IF EXISTS abonos;
         DROP TABLE IF EXISTS cuotas;
         DROP TABLE IF EXISTS venta_items;
         DROP TABLE IF EXISTS ventas;
         DROP TABLE IF EXISTS productos;
         DROP TABLE IF EXISTS clientes;`,
        { transaction },
      );
    });
  },
};
