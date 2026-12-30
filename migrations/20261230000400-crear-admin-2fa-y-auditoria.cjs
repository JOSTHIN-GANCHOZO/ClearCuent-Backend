'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('admin_totp', {
      usuario_id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        references: { model: 'usuarios', key: 'id' },
        onDelete: 'CASCADE',
      },
      secreto_cifrado: { type: Sequelize.TEXT, allowNull: false },
      habilitado: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      confirmado_en: { type: Sequelize.DATE, allowNull: true },
      ultimo_paso_usado: { type: Sequelize.BIGINT, allowNull: true },
      intentos_fallidos: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      bloqueado_hasta: { type: Sequelize.DATE, allowNull: true },
      creado_en: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      actualizado_en: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
    });

    await queryInterface.createTable('admin_codigos_recuperacion', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      usuario_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'usuarios', key: 'id' },
        onDelete: 'CASCADE',
      },
      hash_codigo: { type: Sequelize.STRING(128), allowNull: false },
      usado_en: { type: Sequelize.DATE, allowNull: true },
      creado_en: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
    });
    await queryInterface.addIndex('admin_codigos_recuperacion', ['usuario_id', 'usado_en']);

    await queryInterface.createTable('admin_desafios_2fa', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      usuario_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'usuarios', key: 'id' },
        onDelete: 'CASCADE',
      },
      hash_desafio: { type: Sequelize.STRING(128), allowNull: false },
      tipo: { type: Sequelize.STRING(24), allowNull: false },
      expira_en: { type: Sequelize.DATE, allowNull: false },
      usado_en: { type: Sequelize.DATE, allowNull: true },
      creado_en: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
    });
    await queryInterface.addIndex('admin_desafios_2fa', ['usuario_id', 'expira_en']);

    await queryInterface.createTable('auditoria_eventos', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      actor_id: { type: Sequelize.UUID, allowNull: true },
      actor_rol: { type: Sequelize.STRING(16), allowNull: false },
      accion: { type: Sequelize.STRING(64), allowNull: false },
      entidad: { type: Sequelize.STRING(48), allowNull: false },
      entidad_id: { type: Sequelize.STRING(64), allowNull: true },
      resultado: { type: Sequelize.STRING(24), allowNull: false },
      motivo: { type: Sequelize.TEXT, allowNull: true },
      correlacion_id: { type: Sequelize.STRING(64), allowNull: true },
      metadatos_json: { type: Sequelize.JSONB, allowNull: false, defaultValue: {} },
      creado_en: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
    });
    await queryInterface.addIndex('auditoria_eventos', ['creado_en']);
    await queryInterface.addIndex('auditoria_eventos', ['actor_rol', 'accion']);
    await queryInterface.addIndex('auditoria_eventos', ['correlacion_id']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('auditoria_eventos');
    await queryInterface.dropTable('admin_desafios_2fa');
    await queryInterface.dropTable('admin_codigos_recuperacion');
    await queryInterface.dropTable('admin_totp');
  },
};
