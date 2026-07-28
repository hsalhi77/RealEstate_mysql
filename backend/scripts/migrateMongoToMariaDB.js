import dotenv from 'dotenv';
import mongoose from 'mongoose';
import db from '../models/index.js';

// Old Mongoose models (kept as backups)
import User from '../models/mongoose/userModel.js';
import { Admin } from '../models/mongoose/userModel.js';
import Property from '../models/mongoose/propertyModel.js';
import Appointment from '../models/mongoose/appointmentModel.js';
import Form from '../models/mongoose/formModel.js';
import News from '../models/mongoose/newsModel.js';
import SearchCache from '../models/mongoose/searchCacheModel.js';
import TrendsCache from '../models/mongoose/trendsCacheModel.js';
import Stats from '../models/mongoose/statsModel.js';
import AdminActivityLog from '../models/mongoose/adminActivityLogModel.js';
import AIModel from '../models/mongoose/aiModelModel.js';

dotenv.config({ path: './.env.local' });
dotenv.config({ path: './.env' });

const BATCH_SIZE = 200;

async function migrateCollection({ name, fetch, insert, idField = '_id' }) {
  console.log(`\n📦 Migrating ${name}...`);
  const docs = await fetch();
  if (!docs.length) {
    console.log(`  ℹ️ No ${name} documents to migrate`);
    return { count: 0, idMap: new Map() };
  }

  const idMap = new Map();
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = docs.slice(i, i + BATCH_SIZE).map(d => {
      const { _id, __v, ...rest } = d;
      return rest;
    });
    const created = await insert(batch);
    created.forEach((record, idx) => {
      const originalId = docs[i + idx][idField]?.toString();
      if (originalId) idMap.set(originalId, record.id);
    });
  }
  console.log(`  ✅ Migrated ${docs.length} ${name}`);
  return { count: docs.length, idMap };
}

async function main() {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error('MONGO_URI is not set');
    }

    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
    console.log('✅ Connected to MongoDB');

    await db.sequelize.authenticate();
    console.log('✅ Connected to MariaDB');

    // Optional: truncate target tables in reverse dependency order
    console.log('\n🧹 Truncating existing MariaDB data...');
    await db.sequelize.query('SET FOREIGN_KEY_CHECKS = 0');
    await db.sequelize.query('TRUNCATE TABLE appointment_feedback');
    await db.sequelize.query('TRUNCATE TABLE appointment_guests');
    await db.sequelize.query('TRUNCATE TABLE appointments');
    await db.sequelize.query('TRUNCATE TABLE property_amenities');
    await db.sequelize.query('TRUNCATE TABLE property_images');
    await db.sequelize.query('TRUNCATE TABLE properties');
    await db.sequelize.query('TRUNCATE TABLE admin_activity_logs');
    await db.sequelize.query('TRUNCATE TABLE stats');
    await db.sequelize.query('TRUNCATE TABLE search_caches');
    await db.sequelize.query('TRUNCATE TABLE trends_caches');
    await db.sequelize.query('TRUNCATE TABLE newsletter_subscriptions');
    await db.sequelize.query('TRUNCATE TABLE forms');
    await db.sequelize.query('TRUNCATE TABLE ai_models');
    await db.sequelize.query('TRUNCATE TABLE users');
    await db.sequelize.query('SET FOREIGN_KEY_CHECKS = 1');
    console.log('✅ Tables truncated');

    // Users
    const { idMap: userIdMap } = await migrateCollection({
      name: 'users',
      fetch: async () => User.find().lean(),
      insert: async (batch) => {
        const records = batch.map(u => ({
          name: u.name,
          email: u.email,
          password: u.password,
          phone: u.phone || null,
          avatar: u.avatar || null,
          role: 'user',
          status: u.status || 'active',
          suspendedUntil: u.suspendedUntil || null,
          emailVerified: u.isEmailVerified ?? false,
          verificationToken: u.emailVerificationToken || null,
          refreshToken: null,
          userRefreshTokenHash: u.userRefreshTokenHash || null,
          userRefreshTokenExpiry: u.userRefreshTokenExpiry || null,
          failedLoginAttempts: u.failedLoginAttempts || 0,
          lockUntil: u.lockUntil || null,
          isEmailVerified: u.isEmailVerified ?? false,
          emailVerificationToken: u.emailVerificationToken || null,
          verificationTokenExpiry: u.verificationTokenExpiry || null,
          resetToken: u.resetToken || null,
          resetTokenExpire: u.resetTokenExpire || null,
          suspendReason: u.suspendReason || null,
          suspendedAt: u.suspendedAt || null,
          suspendedBy: u.suspendedBy || null,
          banReason: u.banReason || null,
          bannedAt: u.bannedAt || null,
          bannedBy: u.bannedBy || null,
          createdAt: u.createdAt,
          updatedAt: u.updatedAt,
        }));
        return db.User.bulkCreate(records, { returning: true });
      },
    });

    // Admins (merge into users with role=admin)
    const adminDocs = await Admin.find().lean();
    if (adminDocs.length) {
      console.log('\n📦 Migrating admins...');
      for (const admin of adminDocs) {
        const existing = await db.User.findOne({ where: { email: admin.email } });
        if (existing) {
          await existing.update({ role: 'admin' });
        } else {
          await db.User.create({
            name: 'Admin',
            email: admin.email,
            password: admin.password,
            role: 'admin',
            status: 'active',
            createdAt: admin.createdAt,
            updatedAt: admin.updatedAt,
          });
        }
      }
      console.log(`  ✅ Migrated ${adminDocs.length} admins`);
    }

    // Properties (with images + amenities)
    console.log('\n📦 Migrating properties...');
    const propertyDocs = await Property.find().lean();
    const propertyIdMap = new Map();
    if (propertyDocs.length) {
      for (const p of propertyDocs) {
        const property = await db.Property.create({
          postedById: p.postedBy ? userIdMap.get(p.postedBy.toString()) || null : null,
          title: p.title,
          description: p.description,
          price: p.price,
          location: p.location,
          type: p.type,
          beds: p.beds,
          baths: p.baths,
          sqft: p.sqft,
          availability: p.availability,
          phone: p.phone,
          googleMapLink: p.googleMapLink || null,
          rejectionReason: p.rejectionReason || null,
          status: p.status || 'active',
          expiresAt: p.expiresAt || null,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        });

        propertyIdMap.set(p._id.toString(), property.id);

        if (Array.isArray(p.image) && p.image.length) {
          await db.PropertyImage.bulkCreate(
            p.image.map((url, idx) => ({ propertyId: property.id, url, order: idx }))
          );
        }

        if (Array.isArray(p.amenities) && p.amenities.length) {
          const amenityRecords = p.amenities
            .map(a => (typeof a === 'string' ? a : a?.name))
            .filter(Boolean)
            .map(name => ({ propertyId: property.id, name }));
          if (amenityRecords.length) {
            await db.PropertyAmenity.bulkCreate(amenityRecords);
          }
        }
      }
      console.log(`  ✅ Migrated ${propertyDocs.length} properties`);
    } else {
      console.log('  ℹ️ No properties to migrate');
    }

    // Appointments (with guest info + feedback)
    console.log('\n📦 Migrating appointments...');
    const appointmentDocs = await Appointment.find().lean();
    if (appointmentDocs.length) {
      for (const a of appointmentDocs) {
        const propertyId = propertyIdMap.get(a.propertyId?.toString());
        if (!propertyId) {
          console.warn(`  ⚠️ Skipping appointment ${a._id}: property not found`);
          continue;
        }

        const appointment = await db.Appointment.create({
          propertyId,
          userId: a.userId ? userIdMap.get(a.userId.toString()) || null : null,
          date: a.date,
          time: a.time,
          status: a.status || 'pending',
          notes: a.notes || null,
          meetingLink: a.meetingLink || null,
          cancelReason: a.cancelReason || null,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        });

        if (a.guestInfo && (a.guestInfo.name || a.guestInfo.email)) {
          await db.AppointmentGuest.create({
            appointmentId: appointment.id,
            name: a.guestInfo.name || 'Guest',
            email: a.guestInfo.email || 'guest@example.com',
            phone: a.guestInfo.phone || null,
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
          });
        }

        if (a.feedback && (a.feedback.rating || a.feedback.comment)) {
          await db.AppointmentFeedback.create({
            appointmentId: appointment.id,
            rating: a.feedback.rating || null,
            comment: a.feedback.comment || null,
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
          });
        }
      }
      console.log(`  ✅ Migrated ${appointmentDocs.length} appointments`);
    } else {
      console.log('  ℹ️ No appointments to migrate');
    }

    // Contact forms
    await migrateCollection({
      name: 'forms',
      fetch: async () => Form.find().lean(),
      insert: async (batch) => db.Form.bulkCreate(batch.map(f => ({
        name: f.name,
        email: f.email,
        phone: f.phone || null,
        message: f.message,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      })), { returning: true }),
    });

    // Newsletter subscriptions
    await migrateCollection({
      name: 'newsletter subscriptions',
      fetch: async () => News.find().lean(),
      insert: async (batch) => db.NewsletterSubscription.bulkCreate(batch.map(n => ({
        email: n.email,
        createdAt: n.createdAt,
        updatedAt: n.updatedAt,
      })), { returning: true, ignoreDuplicates: true }),
    });

    // Search cache
    await migrateCollection({
      name: 'search caches',
      fetch: async () => SearchCache.find().lean(),
      insert: async (batch) => db.SearchCache.bulkCreate(batch.map(c => ({
        cacheKey: c.cacheKey,
        data: c.data,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      })), { returning: true }),
    });

    // Trends cache
    await migrateCollection({
      name: 'trends caches',
      fetch: async () => TrendsCache.find().lean(),
      insert: async (batch) => db.TrendsCache.bulkCreate(batch.map(c => ({
        cacheKey: c.cacheKey,
        data: c.data,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      })), { returning: true }),
    });

    // Stats
    await migrateCollection({
      name: 'stats',
      fetch: async () => Stats.find().lean(),
      insert: async (batch) => db.Stat.bulkCreate(batch.map(s => ({
        endpoint: s.endpoint,
        method: s.method,
        responseTime: s.responseTime,
        statusCode: s.statusCode,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })), { returning: true }),
    });

    // AI models
    const aiModelDocs = await AIModel.find().lean();
    if (aiModelDocs.length) {
      console.log('\n📦 Migrating AI models...');
      await db.AIModel.bulkCreate(aiModelDocs.map(m => ({
        name: m.name,
        slug: m.slug,
        modelId: m.modelId,
        provider: m.provider,
        badge: m.badge,
        description: m.description,
        isActive: m.isActive ?? true,
        isDefault: m.isDefault ?? false,
        order: m.order ?? 0,
        config: m.config,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      })), { ignoreDuplicates: true });
      console.log(`  ✅ Migrated ${aiModelDocs.length} AI models`);
    } else {
      console.log('  ℹ️ No AI models to migrate; defaults will be seeded on first use');
    }

    // Admin activity logs
    const logDocs = await AdminActivityLog.find().lean();
    if (logDocs.length) {
      console.log('\n📦 Migrating admin activity logs...');
      for (const l of logDocs) {
        await db.AdminActivityLog.create({
          adminEmail: l.adminEmail,
          action: l.action,
          targetType: l.targetType,
          targetId: l.targetId ? (userIdMap.get(l.targetId.toString()) || propertyIdMap.get(l.targetId.toString()) || null) : null,
          targetName: l.targetName,
          metadata: l.metadata || {},
          ipAddress: l.ipAddress || 'unknown',
          userAgent: l.userAgent || 'unknown',
          createdAt: l.createdAt,
          updatedAt: l.updatedAt,
        });
      }
      console.log(`  ✅ Migrated ${logDocs.length} admin activity logs`);
    } else {
      console.log('  ℹ️ No admin activity logs to migrate');
    }

    console.log('\n🎉 Migration completed successfully');
  } catch (error) {
    console.error('\n❌ Migration failed:', error.message);
    console.error(error.stack);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    await db.sequelize.close();
    console.log('\n🔌 Connections closed');
  }
}

main();
