'use strict';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `ALTER TABLE usuarios
           ADD COLUMN IF NOT EXISTS acceso_admin_revocado_en TIMESTAMPTZ NULL;

         CREATE TABLE IF NOT EXISTS contextos_auth_web (
           id UUID PRIMARY KEY,
           hash_verificador CHAR(64) NOT NULL UNIQUE,
           hash_csrf CHAR(64) NOT NULL UNIQUE,
           creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
           expira_en TIMESTAMPTZ NOT NULL,
           consumido_en TIMESTAMPTZ NULL,
           CONSTRAINT contextos_auth_web_expira_check CHECK (expira_en > creado_en)
         );

         CREATE TABLE IF NOT EXISTS sesiones_web (
           id UUID PRIMARY KEY,
           usuario_id UUID NOT NULL REFERENCES usuarios(id) ON UPDATE RESTRICT ON DELETE CASCADE,
           rol VARCHAR(16) NOT NULL CHECK (rol IN ('ADMIN', 'MERCHANT')),
           hash_verificador CHAR(64) NOT NULL UNIQUE,
           hash_csrf CHAR(64) NOT NULL,
           creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
           expira_en TIMESTAMPTZ NOT NULL,
           revocado_en TIMESTAMPTZ NULL,
           motivo_revocacion VARCHAR(32) NULL,
           CONSTRAINT sesiones_web_expira_check CHECK (expira_en > creado_en),
           CONSTRAINT sesiones_web_revocacion_check CHECK (
             (revocado_en IS NULL AND motivo_revocacion IS NULL) OR
             (revocado_en IS NOT NULL AND motivo_revocacion IS NOT NULL)
           )
         );

         CREATE UNIQUE INDEX IF NOT EXISTS sesiones_web_admin_unica_activa_idx
           ON sesiones_web(usuario_id)
           WHERE revocado_en IS NULL AND rol = 'ADMIN';

         CREATE INDEX IF NOT EXISTS sesiones_web_usuario_idx
           ON sesiones_web(usuario_id, revocado_en, expira_en);`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `DROP INDEX IF EXISTS sesiones_web_usuario_idx;
         DROP INDEX IF EXISTS sesiones_web_admin_unica_activa_idx;
         DROP TABLE IF EXISTS sesiones_web;
         DROP TABLE IF EXISTS contextos_auth_web;
         ALTER TABLE usuarios DROP COLUMN IF EXISTS acceso_admin_revocado_en;`,
        { transaction },
      );
    });
  },
};
