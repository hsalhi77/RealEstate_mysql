module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('properties', {
      id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        autoIncrement: true,
      },
      posted_by: {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: {
          model: 'users',
          key: 'id',
        },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      title: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      price: {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: false,
      },
      location: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      type: {
        type: Sequelize.STRING(50),
        allowNull: false,
      },
      beds: {
        type: Sequelize.INTEGER,
        allowNull: true,
      },
      baths: {
        type: Sequelize.INTEGER,
        allowNull: true,
      },
      sqft: {
        type: Sequelize.INTEGER,
        allowNull: true,
      },
      availability: {
        type: Sequelize.STRING(50),
        allowNull: true,
      },
      phone: {
        type: Sequelize.STRING(20),
        allowNull: true,
      },
      google_map_link: {
        type: Sequelize.STRING(500),
        allowNull: true,
      },
      rejection_reason: {
        type: Sequelize.STRING(500),
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM('pending', 'active', 'rejected', 'expired'),
        defaultValue: 'pending',
        allowNull: false,
      },
      expires_at: {
        type: Sequelize.DATE,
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

    await queryInterface.addIndex('properties', ['status']);
    await queryInterface.addIndex('properties', ['created_at']);
    await queryInterface.addIndex('properties', ['posted_by']);
    await queryInterface.addIndex('properties', ['status', 'created_at']);
    await queryInterface.addIndex('properties', ['posted_by', 'created_at']);
    await queryInterface.addIndex('properties', ['expires_at']);
    await queryInterface.addIndex('properties', ['price', 'beds', 'type', 'location']);
    await queryInterface.sequelize.query(
      'CREATE FULLTEXT INDEX properties_title_location_description_fulltext ON properties(title, location, description)'
    );
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable('properties');
  },
};
