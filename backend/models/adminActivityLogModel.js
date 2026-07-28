export default (sequelize, DataTypes) => {
  const AdminActivityLog = sequelize.define('AdminActivityLog', {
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
    adminEmail: {
      type: DataTypes.STRING(255),
      allowNull: false,
      field: 'admin_email',
    },
    action: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    targetPropertyId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'target_property_id',
      references: {
        model: 'properties',
        key: 'id',
      },
    },
    targetUserId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'target_user_id',
      references: {
        model: 'users',
        key: 'id',
      },
    },
    targetAppointmentId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'target_appointment_id',
      references: {
        model: 'appointments',
        key: 'id',
      },
    },
    targetType: {
      type: DataTypes.ENUM('property', 'user', 'appointment', 'system'),
      allowNull: false,
      field: 'target_type',
    },
    metadata: {
      type: DataTypes.JSON,
      allowNull: true,
    },
  }, {
    tableName: 'admin_activity_logs',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  AdminActivityLog.prototype.toJSON = function () {
    const values = { ...this.get() };
    // Build a targetId virtual for API compatibility
    if (values.targetType === 'property') values.targetId = values.targetPropertyId;
    else if (values.targetType === 'user') values.targetId = values.targetUserId;
    else if (values.targetType === 'appointment') values.targetId = values.targetAppointmentId;
    else values.targetId = null;
    return values;
  };

  return AdminActivityLog;
};
