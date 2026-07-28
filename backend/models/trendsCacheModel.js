export default (sequelize, DataTypes) => {
  const TrendsCache = sequelize.define('TrendsCache', {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    cacheKey: {
      type: DataTypes.STRING(255),
      allowNull: false,
      unique: true,
      field: 'cache_key',
    },
    data: {
      type: DataTypes.JSON,
      allowNull: false,
    },
  }, {
    tableName: 'trends_caches',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  return TrendsCache;
};
