import dotenv from 'dotenv';
import db from '../models/index.js';

// Load environment variables
dotenv.config({ path: './.env.local' });
dotenv.config({ path: './.env' });

const { User } = db;

const createAdminUser = async () => {
  try {
    await db.sequelize.authenticate();
    console.log('Connected to MariaDB');

    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
      throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD must be set in environment variables');
    }

    const existingAdmin = await User.findOne({ where: { email: process.env.ADMIN_EMAIL } });
    if (existingAdmin) {
      if (existingAdmin.role !== 'admin') {
        await existingAdmin.update({ role: 'admin' });
        console.log('Existing user promoted to admin');
      } else {
        console.log('Admin user already exists');
      }
      return;
    }

    await User.create({
      name: 'Admin',
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
      role: 'admin',
      status: 'active',
    });

    console.log('Admin user created successfully');
    console.log('Email:', process.env.ADMIN_EMAIL);
    console.log('Password has been hashed and stored securely');
  } catch (error) {
    console.error('Error creating admin user:', error.message);
    process.exitCode = 1;
  } finally {
    await db.sequelize.close();
    console.log('MariaDB connection closed');
  }
};

createAdminUser();
