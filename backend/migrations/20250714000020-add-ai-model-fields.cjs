module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('ai_models', 'slug', {
      type: Sequelize.STRING(100),
      allowNull: true,
    });
    await queryInterface.addColumn('ai_models', 'badge', {
      type: Sequelize.STRING(100),
      allowNull: true,
    });
    await queryInterface.addColumn('ai_models', 'description', {
      type: Sequelize.TEXT,
      allowNull: true,
    });
    await queryInterface.addColumn('ai_models', 'is_default', {
      type: Sequelize.BOOLEAN,
      defaultValue: false,
      allowNull: false,
    });
    await queryInterface.addColumn('ai_models', 'order', {
      type: Sequelize.INTEGER,
      defaultValue: 0,
      allowNull: false,
    });

    await queryInterface.addIndex('ai_models', ['slug'], { unique: true });
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.removeColumn('ai_models', 'slug');
    await queryInterface.removeColumn('ai_models', 'badge');
    await queryInterface.removeColumn('ai_models', 'description');
    await queryInterface.removeColumn('ai_models', 'is_default');
    await queryInterface.removeColumn('ai_models', 'order');
  },
};
