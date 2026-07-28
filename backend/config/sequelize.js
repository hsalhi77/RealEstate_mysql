import { Sequelize } from 'sequelize';
import dotenv from 'dotenv';

dotenv.config({ path: './.env.local' });
dotenv.config();

const config = {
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
};

export const sequelize = new Sequelize(
  config.database,
  config.username,
  config.password,
  config
);

export const connectdb = async () => {
  try {
    if (!config.host || !config.database || !config.username) {
      throw new Error('Database configuration is incomplete. Check DB_HOST, DB_NAME, DB_USER, DB_PASSWORD');
    }
    await sequelize.authenticate();
    if (process.env.NODE_ENV === 'production') {
      console.log(`MariaDB Connected: ${config.host}`);
    }
    return sequelize;
  } catch (error) {
    console.error(`❌ MariaDB Connection Error: ${error.message}`);
    if (process.env.NODE_ENV === 'production') {
      console.log('🔄 Retrying connection in 5 seconds...');
      setTimeout(() => connectdb(), 5000);
    } else {
      throw error;
    }
  }
};

export default sequelize;
