export default (sequelize, DataTypes) => {
  const Property = sequelize.define('Property', {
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
    postedById: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: 'posted_by',
      references: {
        model: 'users',
        key: 'id',
      },
    },
    title: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    price: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
    },
    location: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    type: {
      type: DataTypes.STRING(50),
      allowNull: false,
    },
    beds: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    baths: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    sqft: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    availability: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    phone: {
      type: DataTypes.STRING(20),
      allowNull: true,
    },
    googleMapLink: {
      type: DataTypes.STRING(500),
      allowNull: true,
      field: 'google_map_link',
    },
    rejectionReason: {
      type: DataTypes.STRING(500),
      allowNull: true,
      field: 'rejection_reason',
    },
    status: {
      type: DataTypes.ENUM('pending', 'active', 'rejected', 'expired'),
      defaultValue: 'pending',
      allowNull: false,
    },
    expiresAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: 'expires_at',
    },
  }, {
    tableName: 'properties',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  Property.prototype.toJSON = function () {
    const values = { ...this.get() };
    // Map associated images to the legacy `image` array of URLs
    if (values.images) {
      values.image = values.images.map((img) => {
        const imgJson = img.toJSON ? img.toJSON() : img;
        return imgJson.url;
      });
      delete values.images;
    }
    if (values.amenities) {
      values.amenities = values.amenities.map((a) => (a.toJSON ? a.toJSON() : a));
    }
    if (values.postedByUser) {
      values.postedBy = values.postedByUser.toJSON ? values.postedByUser.toJSON() : values.postedByUser;
      delete values.postedByUser;
    }
    return values;
  };

  return Property;
};
