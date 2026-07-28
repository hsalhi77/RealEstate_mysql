module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('appointments', 'time', {
      type: Sequelize.STRING(20),
      allowNull: true,
    });
    await queryInterface.addColumn('appointments', 'meeting_link', {
      type: Sequelize.STRING(500),
      allowNull: true,
    });
    await queryInterface.addColumn('appointments', 'cancel_reason', {
      type: Sequelize.STRING(500),
      allowNull: true,
    });
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.removeColumn('appointments', 'time');
    await queryInterface.removeColumn('appointments', 'meeting_link');
    await queryInterface.removeColumn('appointments', 'cancel_reason');
  },
};
