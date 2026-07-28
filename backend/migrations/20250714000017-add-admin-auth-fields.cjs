module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('admins', 'refresh_token_hash', {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
    await queryInterface.addColumn('admins', 'refresh_token_expiry', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn('admins', 'failed_login_attempts', {
      type: Sequelize.INTEGER,
      defaultValue: 0,
      allowNull: false,
    });
    await queryInterface.addColumn('admins', 'lock_until', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn('admins', 'last_login', {
      type: Sequelize.DATE,
      allowNull: true,
    });

    await queryInterface.addIndex('admins', ['refresh_token_hash']);
  },

  down: async (queryInterface, Sequelize) => {
    const columns = [
      'refresh_token_hash',
      'refresh_token_expiry',
      'failed_login_attempts',
      'lock_until',
      'last_login',
    ];
    for (const col of columns) {
      await queryInterface.removeColumn('admins', col);
    }
  },
};
