import bcrypt from 'bcryptjs';

export default (sequelize, DataTypes) => {
  const User = sequelize.define('User', {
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
    name: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    email: {
      type: DataTypes.STRING(255),
      allowNull: false,
      unique: true,
      validate: {
        isEmail: true,
      },
    },
    password: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    phone: {
      type: DataTypes.STRING(20),
      allowNull: true,
    },
    avatar: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    role: {
      type: DataTypes.ENUM('user', 'admin'),
      defaultValue: 'user',
      allowNull: false,
    },
    status: {
      type: DataTypes.ENUM('active', 'suspended', 'banned'),
      defaultValue: 'active',
      allowNull: false,
    },
    suspendedUntil: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'suspended_until',
    },
    emailVerified: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false,
      field: 'email_verified',
    },
    verificationToken: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'verification_token',
    },
    refreshToken: {
      type: DataTypes.STRING(500),
      allowNull: true,
      field: 'refresh_token',
    },
    userRefreshTokenHash: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'user_refresh_token_hash',
    },
    userRefreshTokenExpiry: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'user_refresh_token_expiry',
    },
    failedLoginAttempts: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      field: 'failed_login_attempts',
    },
    lockUntil: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'lock_until',
    },
    isEmailVerified: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false,
      field: 'is_email_verified',
    },
    emailVerificationToken: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'email_verification_token',
    },
    verificationTokenExpiry: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'verification_token_expiry',
    },
    resetToken: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'reset_token',
    },
    resetTokenExpire: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'reset_token_expire',
    },
    suspendReason: {
      type: DataTypes.STRING(500),
      allowNull: true,
      field: 'suspend_reason',
    },
    suspendedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'suspended_at',
    },
    suspendedBy: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'suspended_by',
    },
    banReason: {
      type: DataTypes.STRING(500),
      allowNull: true,
      field: 'ban_reason',
    },
    bannedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'banned_at',
    },
    bannedBy: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'banned_by',
    },
  }, {
    tableName: 'users',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    hooks: {
      beforeCreate: async (user) => {
        if (user.password && !user.password.startsWith('$2')) {
          const salt = await bcrypt.genSalt(10);
          user.password = await bcrypt.hash(user.password, salt);
        }
      },
      beforeUpdate: async (user) => {
        if (user.changed('password') && user.password && !user.password.startsWith('$2')) {
          const salt = await bcrypt.genSalt(10);
          user.password = await bcrypt.hash(user.password, salt);
        }
      },
    },
  });

  User.prototype.comparePassword = async function (candidatePassword) {
    return bcrypt.compare(candidatePassword, this.password);
  };

  User.prototype.toJSON = function () {
    const values = { ...this.get() };
    delete values.password;
    delete values.refreshToken;
    delete values.verificationToken;
    return values;
  };

  return User;
};
