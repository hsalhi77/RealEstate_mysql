module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('admin_activity_logs', {
      id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },
      admin_email: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      action: {
        type: Sequelize.STRING(100),
        allowNull: false,
      },
      target_property_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: {
          model: 'properties',
          key: 'id',
        },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      target_user_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: {
          model: 'users',
          key: 'id',
        },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      target_appointment_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: {
          model: 'appointments',
          key: 'id',
        },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      target_type: {
        type: Sequelize.ENUM('property', 'user', 'appointment', 'system'),
        allowNull: false,
      },
      metadata: {
        type: Sequelize.JSON,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addIndex('admin_activity_logs', ['admin_email', 'created_at']);
    await queryInterface.addIndex('admin_activity_logs', ['action', 'created_at']);
    await queryInterface.addIndex('admin_activity_logs', ['target_type', 'created_at']);
    await queryInterface.addIndex('admin_activity_logs', ['target_property_id']);
    await queryInterface.addIndex('admin_activity_logs', ['target_user_id']);
    await queryInterface.addIndex('admin_activity_logs', ['target_appointment_id']);
    await queryInterface.addIndex('admin_activity_logs', ['created_at']);
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable('admin_activity_logs');
  },
};
