export default (sequelize, DataTypes) => {
  const PropertyAmenity = sequelize.define('PropertyAmenity', {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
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
    amenity: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
  }, {
    tableName: 'property_amenities',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  return PropertyAmenity;
};
