require('dotenv').config({ path: './.env.local' });
require('dotenv').config();

module.exports = {
  development: {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    database: process.env.DB_NAME || 'RealEstateWebsite',
    username: process.env.DB_USER || 'realuser',
    password: process.env.DB_PASSWORD || '',
    dialect: 'mysql',
    dialectOptions: {
      connectTimeout: 10000,
    },
    pool: {
      max: 20,
      min: 0,
      acquire: 60000,
      idle: 10000,
    },
    logging: process.env.NODE_ENV === 'development' ? console.log : false,
    define: {
      timestamps: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  test: {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    database: process.env.DB_NAME || 'RealEstateWebsite',
    username: process.env.DB_USER || 'realuser',
    password: process.env.DB_PASSWORD || '',
    dialect: 'mysql',
    logging: false,
    define: {
      timestamps: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  production: {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    database: process.env.DB_NAME || 'RealEstateWebsite',
    username: process.env.DB_USER || 'realuser',
    password: process.env.DB_PASSWORD || '',
    dialect: 'mysql',
    dialectOptions: {
      connectTimeout: 10000,
    },
    pool: {
      max: 20,
      min: 0,
      acquire: 60000,
      idle: 10000,
    },
    logging: false,
    define: {
      timestamps: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
};
