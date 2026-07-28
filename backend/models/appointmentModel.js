export default (sequelize, DataTypes) => {
  const Appointment = sequelize.define('Appointment', {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    _id: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.id ? this.id.toString() : null;
      },
    },
    propertyId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: 'property_id',
      references: {
        model: 'properties',
        key: 'id',
      },
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'user_id',
      references: {
        model: 'users',
        key: 'id',
      },
    },
    date: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    time: {
      type: DataTypes.STRING(20),
      allowNull: true,
    },
    status: {
      type: DataTypes.ENUM('pending', 'confirmed', 'cancelled', 'completed'),
      defaultValue: 'pending',
      allowNull: false,
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    meetingLink: {
      type: DataTypes.STRING(500),
      allowNull: true,
      field: 'meeting_link',
    },
    cancelReason: {
      type: DataTypes.STRING(500),
      allowNull: true,
      field: 'cancel_reason',
    },
  }, {
    tableName: 'appointments',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  Appointment.prototype.toJSON = function () {
    const values = { ...this.get() };
    if (values.property) values.property = values.property.toJSON ? values.property.toJSON() : values.property;
    if (values.user) values.user = values.user.toJSON ? values.user.toJSON() : values.user;
    if (values.guestInfo) values.guestInfo = values.guestInfo.toJSON ? values.guestInfo.toJSON() : values.guestInfo;
    if (values.feedback) values.feedback = values.feedback.toJSON ? values.feedback.toJSON() : values.feedback;
    return values;
  };

  return Appointment;
};
