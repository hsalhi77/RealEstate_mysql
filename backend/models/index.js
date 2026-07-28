import { Sequelize, DataTypes } from 'sequelize';
import sequelize from '../config/sequelize.js';

import userModel from './userModel.js';
import adminModel from './adminModel.js';
import propertyModel from './propertyModel.js';
import propertyImageModel from './propertyImageModel.js';
import propertyAmenityModel from './propertyAmenityModel.js';
import appointmentModel from './appointmentModel.js';
import appointmentGuestModel from './appointmentGuestModel.js';
import appointmentFeedbackModel from './appointmentFeedbackModel.js';
import statsModel from './statsModel.js';
import searchCacheModel from './searchCacheModel.js';
import trendsCacheModel from './trendsCacheModel.js';
import adminActivityLogModel from './adminActivityLogModel.js';
import aiModelModel from './aiModelModel.js';
import formModel from './formModel.js';
import newsletterSubscriptionModel from './newsletterSubscriptionModel.js';

const db = {};

// Initialize models
const User = userModel(sequelize, DataTypes);
const Admin = adminModel(sequelize, DataTypes);
const Property = propertyModel(sequelize, DataTypes);
const PropertyImage = propertyImageModel(sequelize, DataTypes);
const PropertyAmenity = propertyAmenityModel(sequelize, DataTypes);
const Appointment = appointmentModel(sequelize, DataTypes);
const AppointmentGuest = appointmentGuestModel(sequelize, DataTypes);
const AppointmentFeedback = appointmentFeedbackModel(sequelize, DataTypes);
const Stat = statsModel(sequelize, DataTypes);
const SearchCache = searchCacheModel(sequelize, DataTypes);
const TrendsCache = trendsCacheModel(sequelize, DataTypes);
const AdminActivityLog = adminActivityLogModel(sequelize, DataTypes);
const AIModel = aiModelModel(sequelize, DataTypes);
const Form = formModel(sequelize, DataTypes);
const NewsletterSubscription = newsletterSubscriptionModel(sequelize, DataTypes);

// Associations
User.hasMany(Property, { foreignKey: 'posted_by', as: 'properties' });
Property.belongsTo(User, { foreignKey: 'posted_by', as: 'postedBy' });

Property.hasMany(PropertyImage, { foreignKey: 'property_id', as: 'images', onDelete: 'CASCADE' });
PropertyImage.belongsTo(Property, { foreignKey: 'property_id', as: 'property' });

Property.hasMany(PropertyAmenity, { foreignKey: 'property_id', as: 'amenities', onDelete: 'CASCADE' });
PropertyAmenity.belongsTo(Property, { foreignKey: 'property_id', as: 'property' });

User.hasMany(Appointment, { foreignKey: 'user_id', as: 'appointments' });
Appointment.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

Property.hasMany(Appointment, { foreignKey: 'property_id', as: 'appointments', onDelete: 'CASCADE' });
Appointment.belongsTo(Property, { foreignKey: 'property_id', as: 'property' });

Appointment.hasOne(AppointmentGuest, { foreignKey: 'appointment_id', as: 'guestInfo', onDelete: 'CASCADE' });
AppointmentGuest.belongsTo(Appointment, { foreignKey: 'appointment_id', as: 'appointment' });

Appointment.hasOne(AppointmentFeedback, { foreignKey: 'appointment_id', as: 'feedback', onDelete: 'CASCADE' });
AppointmentFeedback.belongsTo(Appointment, { foreignKey: 'appointment_id', as: 'appointment' });

db.sequelize = sequelize;
db.Sequelize = Sequelize;

db.User = User;
db.Admin = Admin;
db.Property = Property;
db.PropertyImage = PropertyImage;
db.PropertyAmenity = PropertyAmenity;
db.Appointment = Appointment;
db.AppointmentGuest = AppointmentGuest;
db.AppointmentFeedback = AppointmentFeedback;
db.Stat = Stat;
db.SearchCache = SearchCache;
db.TrendsCache = TrendsCache;
db.AdminActivityLog = AdminActivityLog;
db.AIModel = AIModel;
db.Form = Form;
db.NewsletterSubscription = NewsletterSubscription;

export default db;
